// Sign-in, sessions, 2FA, roles, row-level security and the audit trail, through
// the real server (Fastify inject) over a throwaway data folder. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'pl-auth-'));
process.env.CACHE_DIR = dir;
process.env.API_TOKEN = 't'.repeat(40);
process.env.AUTH_SECRET = 's'.repeat(40);

const { build, registeredRoutes } = await import('../src/server.mjs');
const { store } = await import('../src/store.mjs');
const { setupCodeIfNeeded } = await import('../src/routes/auth.mjs');
const { totp, unbase32, passwordProblems, hashPassword, verifyPassword } = await import('../src/auth/crypto.mjs');
const { ROUTE_PERMISSIONS } = await import('../src/auth/policy.mjs');
const { importJobs } = await import('../src/import/jobs.mjs');
const { runAs } = await import('../src/auth/context.mjs');
const { getUser, findByEmail } = await import('../src/auth/users.mjs');

// Two brands, so a scoped user has something to be kept away from.
const product = (id, brand, title) => ({ id, brand, title, price: 999, mrp: 1999, image: `https://img/${id}.jpg`, url: `https://cliq/${id}`, _search: `${brand} ${title}`.toLowerCase() });
const P = [product('MPNIKE1', 'Nike', 'Women Running Shoes'), product('MPNIKE2', 'Nike', 'Men Polo T-Shirt'), product('MPADI1', 'Adidas', 'Men Running Shoes')];
for (const p of P) { store.products.push(p); store.byId.set(p.id, p); store.brands.set(p.brand, (store.brands.get(p.brand) || 0) + 1); }
const cmp = (p) => ({ anchor: p, matchedAt: new Date().toISOString(), summary: { matchedCount: 1, prices: { tatacliq: 999, myntra: 899 }, cheapest: { platform: 'myntra', price: 899 } },
  competitors: { myntra: { status: 'matched', product: { id: `M-${p.id}`, title: `${p.brand} twin`, price: 899, mrp: 1999, url: `https://m/${p.id}` }, verification: { level: 'review', score: 0.93 } }, ajio: { status: 'no_match' } } });
for (const p of P) store.comparisons.set(p.id, cmp(p));

const app = await build();
await app.ready();
const routes = registeredRoutes;

const H = { authorization: `Bearer ${process.env.API_TOKEN}`, 'x-pricelens-ip': '10.0.0.1', 'x-pricelens-ua': 'test' };
const call = (method, url, { session, body } = {}) => app.inject({ method, url, headers: { ...H, ...(session ? { 'x-pricelens-session': session } : {}) }, ...(body ? { payload: body } : {}) });
const PW = 'correct horse battery staple';
let owner;

test('TOTP matches the RFC 6238 test vectors', () => {
  const key = Buffer.from('12345678901234567890');
  for (const [t, want] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']]) {
    assert.equal(totp(key, t * 1000, { digits: 8 }), want, `t=${t}`);
  }
});

test('passwords: hashed with scrypt, policy refuses weak ones', async () => {
  const h = await hashPassword(PW);
  assert.match(h, /^scrypt\$32768\$8\$1\$/);
  assert.ok(await verifyPassword(PW, h));
  assert.ok(!(await verifyPassword('wrong', h)));
  assert.ok(!(await verifyPassword(PW, null)), 'no hash never verifies');
  assert.ok(passwordProblems('short').length);
  assert.ok(passwordProblems('password1234').length, 'common');
  assert.ok(passwordProblems('alice.smith-2024!x', { email: 'alice.smith@x.com' }).length, 'contains email name');
  assert.deepEqual(passwordProblems(PW), []);
});

test('every route names a permission (nothing is open by omission)', () => {
  const missing = routes.filter((r) => !(r in ROUTE_PERMISSIONS));
  assert.ok(routes.length > 40, `found ${routes.length} routes`);
  assert.deepEqual(missing, []);
});

test('first run: only the setup code creates the owner, and only once', async () => {
  assert.deepEqual((await call('GET', '/api/auth/status')).json(), { setupRequired: true });
  assert.equal((await call('GET', '/api/products')).statusCode, 401, 'nothing without a session');
  const code = setupCodeIfNeeded();
  const bad = await call('POST', '/api/auth/setup', { body: { code: 'WRONG', email: 'owner@x.com', name: 'Owner', password: PW } });
  assert.equal(bad.statusCode, 403);
  const weak = await call('POST', '/api/auth/setup', { body: { code, email: 'owner@x.com', name: 'Owner', password: 'short' } });
  assert.equal(weak.statusCode, 400);
  const ok = await call('POST', '/api/auth/setup', { body: { code, email: 'Owner@X.com', name: 'Owner', password: PW } });
  assert.equal(ok.statusCode, 200);
  owner = ok.json().session;
  assert.equal(ok.json().user.role, 'owner');
  assert.equal(ok.json().user.email, 'owner@x.com', 'emails are case-insensitive');
  assert.equal((await call('POST', '/api/auth/setup', { body: { code, email: 'b@x.com', password: PW } })).statusCode, 409);
  assert.equal((await call('GET', '/api/auth/me', { session: owner })).json().user.email, 'owner@x.com');
});

async function invite(email, role, scope = null) {
  const r = await call('POST', '/api/admin/users', { session: owner, body: { email, name: email.split('@')[0], role, scope } });
  assert.equal(r.statusCode, 201, r.body);
  const set = await call('POST', '/api/auth/reset', { body: { token: r.json().invite.token, password: PW } });
  assert.equal(set.statusCode, 200, set.body);
  const s = await call('POST', '/api/auth/login', { body: { email, password: PW } });
  assert.equal(s.statusCode, 200, s.body);
  return s.json().session;
}

test('sign-in errors never reveal whether an email has an account; accounts lock', async () => {
  await invite('locky@x.com', 'viewer');
  const known = await call('POST', '/api/auth/login', { body: { email: 'locky@x.com', password: 'wrong password 1' } });
  const unknown = await call('POST', '/api/auth/login', { body: { email: 'ghost@x.com', password: 'wrong password 1' } });
  assert.equal(known.statusCode, 401);
  assert.deepEqual(known.json(), unknown.json(), 'same answer for a real and a made-up email');
  for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { body: { email: 'locky@x.com', password: 'wrong password 2' } });
  const locked = await call('POST', '/api/auth/login', { body: { email: 'locky@x.com', password: PW } });
  assert.equal(locked.statusCode, 423, 'the right password does not open a locked account');
  for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { body: { email: 'ghost@x.com', password: 'wrong password 2' } });
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'ghost@x.com', password: 'x' } })).statusCode, 429, 'a made-up email is throttled too');
  const id = findByEmail('locky@x.com').id;
  assert.equal((await call('POST', `/api/admin/users/${id}/unlock`, { session: owner })).statusCode, 200);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'locky@x.com', password: PW } })).statusCode, 200);
});

test('roles: each permission is enforced, and refusals are audited', async () => {
  const viewer = await invite('viewer@x.com', 'viewer');
  const analyst = await invite('analyst@x.com', 'analyst');
  assert.equal((await call('GET', '/api/products', { session: viewer })).statusCode, 200);
  assert.equal((await call('POST', '/api/review/verdict', { session: viewer, body: { cliqId: 'MPNIKE1', platform: 'myntra', verdict: 'same' } })).statusCode, 403);
  assert.equal((await call('GET', '/api/admin/users', { session: analyst })).statusCode, 403);
  assert.equal((await call('GET', '/api/telemetry', { session: analyst })).statusCode, 403);
  assert.equal((await call('GET', '/api/admin/audit', { session: viewer })).statusCode, 403);
  const denied = (await call('GET', '/api/admin/audit?action=access.denied', { session: owner })).json();
  assert.ok(denied.total >= 4, 'refusals are in the trail');
  assert.ok(denied.items.some((e) => e.actor?.email === 'analyst@x.com' && e.outcome === 'denied'), 'who was refused is recorded');
});

test('row-level security: a Nike-only user cannot see Adidas anywhere', async () => {
  const nike = await invite('nike@x.com', 'reviewer', { brands: ['Nike'] });
  const json = async (url) => { const r = await call('GET', url, { session: nike }); assert.equal(r.statusCode, 200, `${url}: ${r.body}`); return r.body; };
  for (const url of ['/api/products', '/api/reports', '/api/brands', '/api/stats', '/api/insights', '/api/review', '/api/export/preview', '/api/export/facets', '/api/recent']) {
    const body = await json(url);
    assert.ok(!/adidas|MPADI1/i.test(body), `${url} leaks Adidas: ${body.slice(0, 200)}`);
  }
  assert.ok((await json('/api/products')).includes('MPNIKE1'), 'their own brand is there');
  assert.equal((await call('GET', '/api/products/MPADI1', { session: nike })).statusCode, 404, 'not 403: existence is not revealed');
  assert.equal((await call('GET', '/api/products/MPADI1/report', { session: nike })).statusCode, 404);
  assert.equal((await call('POST', '/api/review/verdict', { session: nike, body: { cliqId: 'MPADI1', platform: 'myntra', verdict: 'different' } })).statusCode, 404);
  const xlsx = await call('GET', '/api/export/comparisons.xlsx', { session: nike });
  assert.equal(xlsx.statusCode, 200);
  assert.ok(!xlsx.rawPayload.includes(Buffer.from('Adidas')), 'the spreadsheet leaves Adidas out');
  const all = await call('GET', '/api/products', { session: owner });
  assert.equal(all.json().total, 3, 'an unscoped user sees everything');
});

test('data files: read first, saved on confirmation, kept to the user\'s own brands', async () => {
  const listing = { status: 'matched', matchType: 'EXACT MATCH', score: 0.95, verification: { level: 'verified' }, product: { id: '460000001001', url: 'https://www.ajio.com/n/p/460000001_blue', brand: 'Nike', title: 'Men Polo', price: 899, mrp: 1999, priceAt: new Date(Date.now() - 7200_000).toISOString() } };
  const was = store.comparisons.get('MPNIKE2');
  store.comparisons.set('MPNIKE2', { ...was, competitors: { ajio: listing }, summary: { matchedCount: 1, prices: { tatacliq: 999, ajio: 899 } } });
  const nike = await invite('files@x.com', 'analyst', { brands: ['Nike'], categories: [] });
  const at = new Date(Date.now() - 3600_000).toISOString();
  const file = Buffer.from(`Ajio link,Brand,Price,MRP,Read at\nhttps://www.ajio.com/n/p/460000001_blue,Nike,799,1999,${at}\nhttps://www.ajio.com/a/p/460000009_red,Adidas,500,1999,${at}\nhttps://www.ajio.com/a/p/460000008_red,Nike,abc,1999,${at}`);
  const send = (extra = '') => app.inject({ method: 'POST', url: `/api/data-files?kind=supplier&source=Data%20Co&filename=a.csv${extra}`, headers: { ...H, 'x-pricelens-session': nike, 'content-type': 'text/csv' }, payload: file });
  const preview = (await send()).json();
  assert.deepEqual([preview.saved, preview.accepted, preview.rejected, preview.shownNow], [false, 1, 2, 1]);
  assert.deepEqual(preview.rejectedRows.map((r) => r.reason), ['This product is outside your access.', 'The selling price is "abc", which is not an amount in rupees.']);
  const price = async () => (await call('GET', '/api/reports', { session: nike })).json().items.find((i) => i.id === 'MPNIKE2').prices.ajio;
  assert.equal(await price(), 899, 'reading a file changes nothing');
  const saved = await send('&confirm=true');
  assert.equal(saved.statusCode, 201);
  assert.equal(await price(), 799);
  assert.equal((await call('GET', '/api/data-files/conflicts', { session: nike })).json().total, 1);
  const viewer = await invite('files-viewer@x.com', 'viewer');
  assert.equal((await call('DELETE', `/api/data-files/${saved.json().id}`, { session: viewer })).statusCode, 403);
  assert.equal((await call('DELETE', `/api/data-files/${saved.json().id}`, { session: nike })).statusCode, 200);
  assert.equal(await price(), 899, 'taking it back restores the earlier price');
  store.comparisons.set('MPNIKE2', was);
});

test('import jobs belong to whoever started them', async () => {
  const a = await invite('a@x.com', 'analyst');
  const b = await invite('b@x.com', 'analyst');
  const ua = getUser(findByEmail('a@x.com').id);
  const job = runAs(ua, () => importJobs.create({ filename: 'x.xlsx', parsed: { rowsScanned: 1, linksFound: 1, duplicates: 0, total: 1, items: [] } }));
  assert.equal((await call('GET', `/api/import/${job.id}`, { session: a })).statusCode, 200);
  assert.equal((await call('GET', `/api/import/${job.id}`, { session: b })).statusCode, 404);
  assert.ok(!(await call('GET', '/api/import', { session: b })).body.includes(job.id));
  assert.equal((await call('POST', `/api/import/${job.id}/cancel`, { session: b })).statusCode, 404);
  assert.equal((await call('GET', `/api/import/${job.id}`, { session: owner })).statusCode, 200, 'admins see every job');
});

test('two-factor: enrol, sign in with a code, refuse a replayed code, recovery codes work once', async () => {
  const s = await invite('mfa@x.com', 'viewer');
  const { secret } = (await call('POST', '/api/auth/mfa/enroll', { session: s })).json();
  const now = Date.now();
  const conf = await call('POST', '/api/auth/mfa/confirm', { session: s, body: { code: totp(unbase32(secret), now - 30_000) } });
  assert.equal(conf.statusCode, 200);
  const codes = conf.json().recoveryCodes;
  assert.equal(codes.length, 10);
  const step1 = (await call('POST', '/api/auth/login', { body: { email: 'mfa@x.com', password: PW } })).json();
  assert.equal(step1.mfaRequired, true);
  assert.ok(!step1.session, 'a password alone is not a session');
  const good = await call('POST', '/api/auth/mfa', { body: { challenge: step1.challenge, code: totp(unbase32(secret), now) } });
  assert.equal(good.statusCode, 200);
  const again = (await call('POST', '/api/auth/login', { body: { email: 'mfa@x.com', password: PW } })).json();
  assert.equal((await call('POST', '/api/auth/mfa', { body: { challenge: again.challenge, code: totp(unbase32(secret), now) } })).statusCode, 401, 'a used code is refused');
  assert.equal((await call('POST', '/api/auth/mfa', { body: { challenge: again.challenge, recoveryCode: codes[0] } })).statusCode, 200);
  const third = (await call('POST', '/api/auth/login', { body: { email: 'mfa@x.com', password: PW } })).json();
  assert.equal((await call('POST', '/api/auth/mfa', { body: { challenge: third.challenge, recoveryCode: codes[0] } })).statusCode, 401, 'a recovery code works once');
  const raw = readFileSync(join(dir, 'users.json'), 'utf8');
  assert.ok(!raw.includes(secret), 'the 2FA secret is sealed at rest');
  assert.ok(!raw.includes(codes[1]), 'recovery codes are stored as hashes');
});

test('sessions: sign-out and password change end them; the token is stored only as a hash', async () => {
  const s1 = await invite('sess@x.com', 'viewer');
  const s2 = (await call('POST', '/api/auth/login', { body: { email: 'sess@x.com', password: PW } })).json().session;
  assert.ok(!readFileSync(join(dir, 'sessions.json'), 'utf8').includes(s1));
  const next = 'another long passphrase here';
  assert.equal((await call('POST', '/api/auth/password', { session: s1, body: { current: PW, next } })).json().otherSessionsEnded, 1);
  assert.equal((await call('GET', '/api/auth/me', { session: s2 })).statusCode, 401, 'other sessions ended');
  assert.equal((await call('POST', '/api/auth/logout', { session: s1 })).statusCode, 200);
  assert.equal((await call('GET', '/api/auth/me', { session: s1 })).statusCode, 401, 'signed out');
});

test('admin guards: no escalation, no self-demotion, never zero owners', async () => {
  const admin = await invite('admin@x.com', 'admin');
  assert.equal((await call('POST', '/api/admin/users', { session: admin, body: { email: 'o2@x.com', role: 'owner' } })).statusCode, 403, 'an admin cannot mint owners');
  const adminId = findByEmail('admin@x.com').id, ownerId = findByEmail('owner@x.com').id;
  assert.equal((await call('PATCH', `/api/admin/users/${adminId}`, { session: admin, body: { role: 'viewer' } })).statusCode, 400, 'no self-change');
  assert.equal((await call('PATCH', `/api/admin/users/${ownerId}`, { session: admin, body: { status: 'disabled' } })).statusCode, 403, 'admins cannot touch owners');
  assert.equal((await call('PATCH', `/api/admin/users/${ownerId}`, { session: owner, body: { role: 'admin' } })).statusCode, 400, 'no self-demotion');
  const v = findByEmail('viewer@x.com').id;
  const off = await call('PATCH', `/api/admin/users/${v}`, { session: admin, body: { status: 'disabled' } });
  assert.equal(off.statusCode, 200);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: 'viewer@x.com', password: PW } })).statusCode, 403, 'a disabled account cannot sign in');
});

test('audit: every action is chained; editing a past entry is detected', async () => {
  const log = await call('GET', '/api/admin/audit?pageSize=200', { session: owner });
  const actions = new Set(log.json().items.map((e) => e.action));
  for (const a of ['auth.setup', 'auth.login', 'user.create', 'auth.password.reset', 'access.denied', 'auth.mfa.enable', 'auth.logout', 'user.update', 'export.run']) assert.ok(actions.has(a), `missing ${a}`);
  assert.ok(!JSON.stringify(log.json()).includes(PW), 'no password ever reaches the log');
  assert.equal((await call('GET', '/api/admin/audit/verify', { session: owner })).json().ok, true);
  const f = join(dir, 'audit.log');
  const lines = readFileSync(f, 'utf8').trimEnd().split('\n');
  const e = JSON.parse(lines[3]); e.outcome = 'success'; e.actor = null; lines[3] = JSON.stringify(e);
  writeFileSync(f, `${lines.join('\n')}\n`);
  const v = (await call('GET', '/api/admin/audit/verify', { session: owner })).json();
  assert.equal(v.ok, false);
  assert.equal(v.brokenAt, e.seq);
});
