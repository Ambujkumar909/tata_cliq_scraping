/**
 * PriceLens API — Fastify modular monolith.
 * Serves the Tata CLiQ catalog and live 3-way price comparisons.
 */
import './lib/netstats.mjs'; // first: counts every outbound request from here on
import Fastify from 'fastify';
import { pathToFileURL } from 'node:url';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { config } from './config.mjs';
import { store } from './store.mjs';
import { persistence } from './cache/persistence.mjs';
import metaRoutes from './routes/meta.mjs';
import productRoutes from './routes/products.mjs';
import exportRoutes from './routes/export.mjs';
import importRoutes from './routes/import.mjs';
import reviewRoutes from './routes/review.mjs';
import sizeChartRoutes from './routes/size-charts.mjs';
import automationRoutes from './routes/automation.mjs';
import { startAutomation } from './auto/automation.mjs';
import dataFileRoutes from './routes/data-files.mjs';
import { importJobs } from './import/jobs.mjs';
import { prewarmMyntra } from './sources/myntra.mjs';
import { assertSecureConfig, authorized, isScrape, SECURITY_HEADERS } from './lib/security.mjs';
import { backfillRegistry } from './matching/registry.mjs';
import { tagVerdictPhotos } from './matching/verdicts.mjs';
import { summarize } from './matching/proof.mjs';
import { warmRows } from './browse.mjs';
import { adoptListingStock } from './matching/listing-stock.mjs';
import authRoutes, { setupCodeIfNeeded, seedOwnerFromEnv, ctx } from './routes/auth.mjs';
import adminRoutes from './routes/admin.mjs';
import { ROUTE_PERMISSIONS, can } from './auth/policy.mjs';
import { sessionFor, sweep } from './auth/sessions.mjs';
import { getUser } from './auth/users.mjs';
import { runAs } from './auth/context.mjs';
import { audit } from './auth/audit.mjs';

// Callers with no session read through a scope that matches nothing.
const ANONYMOUS = Object.freeze({ id: 'anonymous', role: null, status: 'anonymous', scope: { brands: ['\u0000'] } });
const routeKey = (req) => `${req.method} ${req.routeOptions?.url}`;
// Facts worth keeping about a change; never passwords or file contents.
const KEEP = ['platform', 'verdict', 'cliqId', 'url'];
const factsOf = (req) => ({
  ...(req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? Object.fromEntries(KEEP.filter((k) => k in req.body).map((k) => [k, req.body[k]])) : {}),
  ...(req.query?.filename ? { filename: req.query.filename } : {}),
});

// Scraping routes share their own, much smaller budget (see lib/security.mjs).
const SCRAPE_RATE_MAX = Number(process.env.SCRAPE_RATE_MAX || 60);

/** Every route as "METHOD /path", recorded as it registers (the permission table must cover them all). */
export const registeredRoutes = [];
export async function build() {
  const app = Fastify({
    logger: { level: config.env === 'production' ? 'info' : 'debug' },
    // A spreadsheet of thousands of links is megabytes; the 1MB default would
    // reject it as a malformed request rather than a large one.
    bodyLimit: config.importMaxUploadMb * 1024 * 1024,
  });

  // Token check first: nothing but our own web server reaches a route or the rate limiter's budget.
  // Then who is asking (their session), and whether their role allows this route.
  app.addHook('onRequest', async (req, reply) => {
    if (!authorized(req.url, req.headers.authorization)) return reply.code(401).send({ error: 'unauthorized', message: 'This request is not allowed.' });
    const session = sessionFor(req.headers['x-pricelens-session']);
    const user = session ? getUser(session.userId) : null;
    req.user = user?.status === 'active' ? user : null;
    req.session = req.user ? session : null;
    if (!req.routeOptions?.url) return; // no such route: Fastify answers 404
    const permission = ROUTE_PERMISSIONS[routeKey(req)];
    if (permission === 'public') return;
    if (!req.user) return reply.code(401).send({ error: 'unauthenticated', message: 'Please sign in.' });
    if (!permission) return reply.code(403).send({ error: 'forbidden', message: 'This action is not available.' }); // fail closed
    if (permission === 'self') return;
    if (req.user.mustChangePassword) return reply.code(403).send({ error: 'password_change_required', message: 'Set a new password to continue.' });
    if (!can(req.user, permission)) {
      audit({ actor: req.user, action: 'access.denied', target: routeKey(req), outcome: 'denied', ...ctx(req), details: { permission } });
      return reply.code(403).send({ error: 'forbidden', message: 'Your role does not allow this.' });
    }
  });
  // Every handler runs as its user: the store applies their row-level scope.
  app.addHook('onRoute', (route) => {
    for (const m of [].concat(route.method)) if (m !== 'HEAD') registeredRoutes.push(`${m} ${route.url}`);
    const handler = route.handler;
    route.handler = function scopedHandler(req, reply) { return runAs(req.user ?? ANONYMOUS, () => handler.call(this, req, reply)); };
  });
  // The trail: every change and every download, with who, from where, and the result.
  // Sign-in and user management write their own, richer entries.
  app.addHook('onResponse', async (req, reply) => {
    const permission = ROUTE_PERMISSIONS[routeKey(req)];
    if (!permission || permission === 'public' || permission === 'self' || req.routeOptions.url.startsWith('/api/admin')) return;
    if (req.method === 'GET' && permission !== 'export:run') return;
    audit({ actor: req.user, action: permission.replace(':', '.'), target: req.params?.id ?? null,
      outcome: reply.statusCode < 400 ? 'success' : 'failure', ...ctx(req),
      details: { route: routeKey(req), status: reply.statusCode, ...factsOf(req) } });
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    return payload;
  });

  // Whatever goes wrong, the answer is a code and a sentence; the detail is logged.
  const SAY = { 400: ['bad_request', 'That request could not be read.'], 413: ['too_large', `That file is larger than ${config.importMaxUploadMb} MB.`],
    415: ['unsupported_format', 'That kind of file is not supported.'], 429: ['too_many_requests', 'Too many requests. Wait a minute and try again.'] };
  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    req.log[status === 500 ? 'error' : 'warn']({ err }, 'request failed');
    const [error, message] = status === 500 ? ['internal_error', 'Something went wrong. Try again in a moment.'] : SAY[status] ?? SAY[400];
    return reply.code(status).send({ error, message });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: 'There is nothing at this address.' }));

  await app.register(cors, { origin: config.corsOrigin.split(','), credentials: true, methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'] });
  await app.register(rateLimit, {
    max: (req) => (isScrape(req.url) ? SCRAPE_RATE_MAX : 300),
    timeWindow: '1 minute',
    // Behind the web proxy every call comes from one address; the proxy names
    // the signed-in user (it overwrites any client-sent value), so budgets are
    // per person, and scraping has its own bucket.
    keyGenerator: (req) => `${isScrape(req.url) ? 'scrape:' : ''}${req.user?.id || req.headers['x-pricelens-ip'] || req.ip}`,
    // A progress bar polls once a second for hours; that is normal use of this
    // API, not abuse, and must not exhaust the shared budget.
    allowList: (req) => req.url.startsWith('/api/import/'),
  });

  /**
   * Spreadsheet uploads arrive as a raw body. Fastify has no parser for these
   * content types, and without one it rejects the upload as unsupported before
   * any route sees it.
   */
  for (const type of [
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
    'text/csv',
  ]) {
    app.addContentTypeParser(type, { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  }

  // A DELETE often names a JSON body and sends none. That is not a mistake.
  const json = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => (req.method === 'DELETE' && !body ? done(null, undefined) : json(req, body, done)));

  app.register(metaRoutes, { prefix: '/api' });
  app.register(productRoutes, { prefix: '/api' });
  app.register(exportRoutes, { prefix: '/api' });
  app.register(importRoutes, { prefix: '/api' });
  app.register(reviewRoutes, { prefix: '/api' });
  app.register(sizeChartRoutes, { prefix: '/api' });
  app.register(dataFileRoutes, { prefix: '/api' });
  app.register(automationRoutes, { prefix: '/api' });
  app.register(authRoutes, { prefix: '/api' });
  app.register(adminRoutes, { prefix: '/api' });

  app.get('/', async () => ({ name: 'PriceLens API', docs: '/api/health' }));

  return app;
}

async function main() {
  assertSecureConfig(config.env);
  await store.load();
  // Existing saved comparisons seed the match registry, so known products go
  // straight to the fast lanes after a deploy.
  const seeded = await backfillRegistry(store.comparisons);
  if (seeded) console.log(`[registry] seeded ${seeded} proven dittos from saved comparisons`);
  await tagVerdictPhotos(store.comparisons);
  await adoptListingStock(store.comparisons);
  // A summary is derived; comparisons saved before reviewer verdicts re-derived
  // it can carry a stale match count.
  for (const [id, cmp] of store.comparisons) {
    const summary = summarize(cmp.anchor?.price, cmp.competitors || {});
    if (JSON.stringify(summary) !== JSON.stringify(cmp.summary)) store.setComparison(id, { ...cmp, summary });
  }
  // Warm Myntra's Akamai cookies now and keep them fresh, so the first click
  // after boot (or after idle) never pays the storefront round-trip.
  prewarmMyntra();
  // Restores saved jobs and restarts anything the last process died mid-run.
  await importJobs.init();
  const app = await build();
  await sweep();
  setInterval(() => sweep().catch(() => {}), 3600_000).unref();
  // The product list answers in milliseconds from its first request on.
  warmRows(store.savedComparisons()).catch((err) => console.warn('[browse] could not prepare the list:', err.message));
  const seededOwner = await seedOwnerFromEnv();
  if (seededOwner) console.log(`[auth] seeded owner ${seededOwner.email} from config; the password must be changed at first sign-in`);
  const code = setupCodeIfNeeded();
  if (code) {
    console.log(`
  ┌──────────────────────────────────────────────┐
  │  PriceLens first-run setup code: ${code}  │
  │  Open the app and create the owner account.  │
  └──────────────────────────────────────────────┘
`);
  }

  const automation = await startAutomation();
  // Flush the pending comparison snapshot before the process goes away —
  // docker stop must not discard matches that were just paid for.
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, async () => {
      automation.stop();
      await app.close().catch(() => {});
      await persistence.close();
      process.exit(0);
    });
  }

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

// Started directly (node src/server.mjs); tests import build() instead.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
