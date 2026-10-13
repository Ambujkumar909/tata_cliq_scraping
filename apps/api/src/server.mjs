/**
 * PriceLens API — Fastify modular monolith.
 * Serves the Tata CLIQ catalog and live 3-way price comparisons.
 */
import './lib/netstats.mjs'; // first: counts every outbound request from here on
import Fastify from 'fastify';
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
import { importJobs } from './import/jobs.mjs';
import { prewarmMyntra } from './sources/myntra.mjs';
import { assertSecureConfig, authorized, isScrape, SECURITY_HEADERS } from './lib/security.mjs';
import { backfillRegistry } from './matching/registry.mjs';
import { tagVerdictPhotos } from './matching/verdicts.mjs';
import { summarize } from './matching/matcher.mjs';
import { adoptListingStock } from './matching/listing-stock.mjs';

// Scraping routes share their own, much smaller budget (see lib/security.mjs).
const SCRAPE_RATE_MAX = Number(process.env.SCRAPE_RATE_MAX || 60);

async function build() {
  const app = Fastify({
    logger: { level: config.env === 'production' ? 'info' : 'debug' },
    // A spreadsheet of thousands of links is megabytes; the 1MB default would
    // reject it as a malformed request rather than a large one.
    bodyLimit: config.importMaxUploadMb * 1024 * 1024,
  });

  // Token check first: nothing unauthenticated reaches a route or the rate limiter's budget.
  app.addHook('onRequest', async (req, reply) => {
    if (!authorized(req.url, req.headers.authorization)) return reply.code(401).send({ error: 'unauthorized' });
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    return payload;
  });

  await app.register(cors, { origin: config.corsOrigin.split(','), credentials: true });
  await app.register(rateLimit, {
    max: (req) => (isScrape(req.url) ? SCRAPE_RATE_MAX : 300),
    timeWindow: '1 minute',
    // Behind the web proxy every call comes from one address; the proxy names
    // the signed-in user (it overwrites any client-sent value), so budgets are
    // per person, and scraping has its own bucket.
    keyGenerator: (req) => `${isScrape(req.url) ? 'scrape:' : ''}${req.headers['x-pricelens-user'] || req.ip}`,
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

  app.register(metaRoutes, { prefix: '/api' });
  app.register(productRoutes, { prefix: '/api' });
  app.register(exportRoutes, { prefix: '/api' });
  app.register(importRoutes, { prefix: '/api' });
  app.register(reviewRoutes, { prefix: '/api' });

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
    if (summary.matchedCount !== cmp.summary?.matchedCount) store.setComparison(id, { ...cmp, summary });
  }
  // Warm Myntra's Akamai cookies now and keep them fresh, so the first click
  // after boot (or after idle) never pays the storefront round-trip.
  prewarmMyntra();
  // Restores saved jobs and restarts anything the last process died mid-run.
  await importJobs.init();
  const app = await build();

  // Flush the pending comparison snapshot before the process goes away —
  // docker stop must not discard matches that were just paid for.
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, async () => {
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

main();
