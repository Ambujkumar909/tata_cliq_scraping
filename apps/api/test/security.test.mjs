import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authorized, assertSecureConfig, isScrape } from '../src/lib/security.mjs';

const T = 'x'.repeat(40);

test('bearer token: required everywhere but health', () => {
  assert.equal(authorized('/api/products', undefined, T), false);
  assert.equal(authorized('/api/products', `Bearer ${'y'.repeat(40)}`, T), false);
  assert.equal(authorized('/api/products', `Bearer ${T}x`, T), false);
  assert.equal(authorized('/api/products', `Bearer ${T}`, T), true);
  assert.equal(authorized('/api/health', undefined, T), true);
  assert.equal(authorized('/api/health?x=1', undefined, T), true);
  assert.equal(authorized('/api/review/verdict', undefined, ''), true); // dev without a token stays open
});

test('production refuses to start without a strong token', () => {
  assert.throws(() => assertSecureConfig('production', ''));
  assert.throws(() => assertSecureConfig('production', 'short'));
  const secret = process.env.AUTH_SECRET;
  delete process.env.AUTH_SECRET;
  assert.throws(() => assertSecureConfig('production', T), /AUTH_SECRET/, 'a strong token alone is not enough');
  process.env.AUTH_SECRET = 'x'.repeat(32);
  assert.doesNotThrow(() => assertSecureConfig('production', T));
  assert.doesNotThrow(() => assertSecureConfig('development', ''));
  if (secret === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = secret;
});

test('scraping routes get their own budget', () => {
  for (const u of ['/api/resolve?url=x', '/api/products/MP1/match', '/api/products/MP1/prefetch', '/api/products/MP1?refresh=true',
    '/api/products/MP1/report?refresh=true', '/api/import?filename=a.xlsx', '/api/import/abc/resume', '/api/charts/harvest']) assert.ok(isScrape(u), u);
  for (const u of ['/api/products', '/api/products/MP1', '/api/products/MP1/report', '/api/import/abc', '/api/import/abc/cancel', '/api/review', '/api/stats']) assert.ok(!isScrape(u), u);
});

test('learned thresholds only ever tighten', async () => {
  process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-verdicts-'));
  const { recordVerdict, learnedThresholds } = await import('../src/matching/verdicts.mjs');
  const base = learnedThresholds().agree;
  // Plenty of labels, every rejection far below the gate: must NOT loosen it.
  for (let i = 0; i < 30; i++) await recordVerdict({ cliqId: `c${i}`, platform: 'myntra', candidateId: `m${i}`, verdict: i % 3 ? 'same' : 'different', garmentScore: i % 3 ? 0.9 : 0.7 });
  assert.equal(learnedThresholds().agree, base);
  // A rejection of a pair the gate itself auto-verified raises it.
  await recordVerdict({ cliqId: 'hi', platform: 'myntra', candidateId: 'hi', verdict: 'different', garmentScore: base + 0.02, proof: { level: 'verified', via: null, mrpGap: 0 } });
  assert.ok(learnedThresholds().agree > base);
});

test('broken or empty JSON is refused, and every method is named to browsers', async () => {
  const app = await (await import('../src/server.mjs')).build();
  const ask = (method, payload) => app.inject({ method, url: '/api/auth/login', headers: { authorization: `Bearer ${process.env.API_TOKEN ?? ''}`, 'content-type': 'application/json' }, ...(payload != null && { payload }) });
  assert.deepEqual([(await ask('POST', '{bad')).statusCode, (await ask('POST', '')).statusCode], [400, 400]);
  const pre = await app.inject({ method: 'OPTIONS', url: '/api/products', headers: { authorization: `Bearer ${process.env.API_TOKEN ?? ''}`, origin: 'http://x', 'access-control-request-method': 'DELETE' } });
  assert.match(pre.headers['access-control-allow-methods'], /DELETE/);
  await app.close();
});
