// An email with an account and one without get the same answers on the same
// tries, so nobody can learn who has an account. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'pl-lock-'));
Object.assign(process.env, { CACHE_DIR: dir, REDIS_URL: '', API_TOKEN: 't'.repeat(40), AUTH_SECRET: 's'.repeat(40), SIGNIN_MISSES_MAX: '20' });
const { build } = await import('../src/server.mjs');
const { createUser, checkPassword, signedIn, _strangers, MAX_STRANGERS } = await import('../src/auth/users.mjs');

const PW = 'correct horse battery staple', MIN = 60_000, realNow = Date.now;
let app, clock = null, ip = 0;
const at = (t) => { clock = t; };
before(async () => {
  Date.now = () => clock ?? realNow();
  app = await build(); await app.ready();
  for (const n of ['known', 'timed', 'idle', 'idle2', 'saved', 'steady']) await createUser({ email: `${n}@x.com`, name: 'K', role: 'viewer', password: PW, mustChangePassword: false });
});
after(async () => { Date.now = realNow; await app.close(); });
// Each try from its own address, so the limit per address stays out of the way.
const login = async (email, password = 'wrong', from = `10.1.${ip >> 8}.${ip++ & 255}`) => {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { authorization: `Bearer ${process.env.API_TOKEN}`, 'x-pricelens-ip': from }, payload: { email, password } });
  const { 'x-request-id': _, ...headers } = r.headers;
  return { status: r.statusCode, body: r.json(), headers: Object.keys(headers).sort(), length: headers['content-length'] };
};

test('same status, body and lock on every try, through three locks that double', async () => {
  let t = realNow();
  const seen = [];
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 7; i++) { // five to lock, two while locked
      at(t);
      const a = await login('known@x.com'), b = await login('nobody@x.com');
      assert.deepEqual(a, b, `round ${round + 1}, try ${i + 1}`);
      seen.push(a.status);
      if (i === 4) assert.equal(Date.parse(a.body.until) - t, 15 * MIN * 2 ** round, 'the lock doubles');
      t += 1000;
    }
    assert.doesNotMatch((await login('known@x.com')).body.message, /account/i);
    assert.equal((await login('known@x.com', PW)).status, 423, 'the right password does not open a locked email');
    t += 15 * MIN * 2 ** round;
  }
  assert.deepEqual(seen, Array(3).fill([401, 401, 401, 401, 423, 423, 423]).flat());
  at(null);
});

test('the lock never lasts more than a day, and a quiet day forgets the count, for both', async () => {
  let t = realNow();
  const lockBoth = async () => { let r; for (let i = 0; i < 5; i++) { at(t); r = [await login('idle@x.com'), await login('idle-nobody@x.com')]; assert.deepEqual(...r); } return Date.parse(r[0].body.until) - t; };
  const lasted = [];
  for (let i = 0; i < 9; i++) { const ms = await lockBoth(); lasted.push(ms / MIN); t += ms + 1; }
  assert.deepEqual(lasted, [15, 30, 60, 120, 240, 480, 960, 1440, 1440]);
  t += 24 * 60 * MIN;
  assert.equal(await lockBoth(), 15 * MIN);
  at(null);
});

test('it takes as long to answer, with and without an account, on the locking try and after it', async () => {
  const took = { timed: [], 'timed-nobody': [] };
  for (let i = 0; i < 24; i++) for (const n of i % 2 ? ['timed', 'timed-nobody'] : ['timed-nobody', 'timed']) {
    const s = process.hrtime.bigint();
    await login(`${n}@x.com`);
    took[n].push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  const mid = (v) => [...v].sort((a, b) => a - b)[v.length >> 1], a = mid(took.timed), b = mid(took['timed-nobody']);
  assert.ok(a > 5 && b > 5, 'both check a password');
  assert.ok(Math.abs(a - b) < Math.max(a, b) * 0.35, `${a.toFixed(1)} ms and ${b.toFixed(1)} ms`);
});

test('the limit per address still holds, for both', async () => {
  for (let i = 0; i < 30; i++) assert.notEqual((await login(`many${i % 15}@x.com`, 'wrong', '10.9.9.9')).status, 429);
  const a = await login('steady@x.com', PW, '10.9.9.9'), b = await login('steady-nobody@x.com', PW, '10.9.9.9');
  assert.deepEqual([a.status, a.body.error], [429, 'too_many']);
  assert.deepEqual(a, b);
  assert.equal((await login('steady@x.com', PW, '10.9.9.8')).status, 200, 'another address is not held back');
});

test('emails without an account cannot fill the memory, and a lock outlasts the crowd', async () => {
  for (let i = 0; i < 5; i++) await checkPassword('kept-nobody@x.com', 'wrong');
  for (let i = 0; i < MAX_STRANGERS * 2; i++) { await checkPassword(`crowd${i}@x.com`, 'wrong'); assert.ok(_strangers() <= MAX_STRANGERS); }
  assert.equal((await checkPassword('kept-nobody@x.com', 'wrong')).error, 'locked');
  at(realNow() + 60 * 24 * 60 * MIN);
  await checkPassword('later@x.com', 'wrong');
  assert.equal(_strangers(), 1, 'old counts are dropped');
  at(null);
});

test('counts are saved without the email itself, and a sign-in clears an account\'s own', async () => {
  for (let i = 0; i < 4; i++) await login('saved@x.com');
  await login('secret-stranger@x.com');
  await signedIn((await checkPassword('saved@x.com', PW)).user);
  assert.equal((await login('saved@x.com')).status, 401, 'counting starts again');
  await new Promise((r) => setTimeout(r, 400));
  const file = readFileSync(join(dir, 'signin-misses.json'), 'utf8');
  assert.ok(JSON.parse(file).length >= 1);
  assert.doesNotMatch(file, /secret-stranger/);
  assert.match(readFileSync(join(dir, 'users.json'), 'utf8'), /"failedLogins": 1/);
});
