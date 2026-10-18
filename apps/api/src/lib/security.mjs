/**
 * API access control: one bearer token, held only by the web server's proxy.
 *
 * The browser never talks to this API; the web app forwards its calls through
 * a server-side route that adds `Authorization: Bearer API_TOKEN` and the
 * signed-in user. So anything reaching here without the token is not ours.
 * /api/health stays open for container healthchecks.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

const OPEN = new Set(['/', '/api/health']);
const digest = (s) => createHash('sha256').update(String(s)).digest();

/** Production must not start without a real token. */
export function assertSecureConfig(env, token = process.env.API_TOKEN || '') {
  if (env === 'production' && token.length < 32) {
    throw new Error('API_TOKEN (32+ characters) is required when NODE_ENV=production');
  }
  // Seals 2FA secrets and keys the audit chain (auth/crypto.mjs).
  if (env === 'production' && (process.env.AUTH_SECRET || '').length < 32) {
    throw new Error('AUTH_SECRET (32+ characters) is required when NODE_ENV=production');
  }
}

/** Constant-time: hashing first makes the comparison length-independent. */
export function authorized(url, header, token = process.env.API_TOKEN || '') {
  if (OPEN.has(String(url).split('?')[0])) return true;
  if (!token) return true; // development without a token: open, as before
  const m = /^Bearer (.+)$/.exec(header || '');
  return Boolean(m) && timingSafeEqual(digest(m[1]), digest(token));
}

/**
 * Routes that make us scrape Myntra/Ajio/CLIQ. Their budget is separate and
 * far smaller: a burst here is what gets our IP banned by the bot walls.
 */
const SCRAPE = /^\/api\/(resolve\b|products\/[^/?]+\/(match|prefetch|suggest)\b|import\/?(\?|$)|import\/[^/]+\/resume\b|charts\/harvest\b)|[?&]refresh=true\b/;
export const isScrape = (url) => SCRAPE.test(url);

export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-site',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};
