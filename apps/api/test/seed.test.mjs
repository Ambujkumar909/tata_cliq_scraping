// A seeded owner from config: created once, on an empty workspace, and locked to
// "change your password" until it has a real one. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-seed-'));
process.env.API_TOKEN = 't'.repeat(40);
process.env.AUTH_SECRET = 's'.repeat(40);
const { build } = await import('../src/server.mjs');
const { seedOwnerFromEnv } = await import('../src/routes/auth.mjs');

const app = await build();
const H = { authorization: `Bearer ${process.env.API_TOKEN}` };
const call = (method, url, { session, body } = {}) => app.inject({ method, url, headers: { ...H, ...(session ? { 'x-pricelens-session': session } : {}) }, ...(body ? { payload: body } : {}) });
const env = { SEED_ADMIN_EMAIL: 'admin@pricelens', SEED_ADMIN_PASSWORD: 'Seeded@pw1' };

test('seeds one owner on an empty workspace, never again', async () => {
  const u = await seedOwnerFromEnv(env);
  assert.equal(u.email, 'admin@pricelens');
  assert.equal(u.role, 'owner');
  assert.equal(await seedOwnerFromEnv(env), null, 'a second boot does nothing');
  assert.equal(await seedOwnerFromEnv({ ...env, SEED_ADMIN_EMAIL: 'other@x.com' }), null, 'never once accounts exist');
  assert.deepEqual((await call('GET', '/api/auth/status')).json(), { setupRequired: false });
});

test('the seeded password signs in, then everything waits for a real password', async () => {
  const r = await call('POST', '/api/auth/login', { body: { email: 'admin@pricelens', password: env.SEED_ADMIN_PASSWORD } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().mustChangePassword, true);
  const s = r.json().session;
  const blocked = await call('GET', '/api/products', { session: s });
  assert.equal(blocked.statusCode, 403);
  assert.equal(blocked.json().error, 'password_change_required');
  assert.equal((await call('POST', '/api/auth/password', { session: s, body: { current: env.SEED_ADMIN_PASSWORD, next: 'short' } })).statusCode, 400, 'the new one must meet the policy');
  assert.equal((await call('POST', '/api/auth/password', { session: s, body: { current: env.SEED_ADMIN_PASSWORD, next: 'a long and proper passphrase' } })).statusCode, 200);
  assert.equal((await call('GET', '/api/products', { session: s })).statusCode, 200, 'now it works');
  assert.equal((await call('GET', '/api/admin/users', { session: s })).statusCode, 200, 'with full owner rights');
});
