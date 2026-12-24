// The work done without anyone pressing a button: what is read again, what a
// refusing shop does to it, and that a restart goes on where it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-auto-'));
const { Automation, DUE, keepAnswers } = await import('../src/auto/automation.mjs');

const H = 3600_000, T0 = Date.now();
const iso = (hoursAgo, now = T0) => new Date(now - hoursAgo * H).toISOString();
const pair = (price, hours, extra = {}) => ({ status: 'matched', verification: { level: 'verified' }, product: { id: '1', brand: 'Acme', title: 'Acme Men Slim Fit Shirt', price, priceAt: iso(hours) }, ...extra });
const cmp = (id, { hours = 1, myntra = pair(900, hours), ajio = { status: 'no_match' } } = {}) => ({ matchedAt: iso(hours), summary: {}, anchor: { id, brand: 'Acme', title: 'Acme Men Slim Fit Shirt', price: 1000, priceAt: iso(hours) }, competitors: { myntra, ajio } });
function setup(all, read, opts = {}) {
  const saved = new Map(all.map((c) => [c.anchor.id, c])), clock = { now: T0 }, asked = [];
  const deps = { list: (id) => (id === undefined ? [...saved.values()] : saved.get(id) ?? null), read: async (id) => { asked.push(id); return read(id, clock.now, asked.length); }, save: (id, c) => saved.set(id, c), busy: () => opts.busy?.() ?? false };
  const make = () => new Automation(deps, { on: true, file: join(process.env.CACHE_DIR, `${opts.name}.json`), clock: () => clock.now });
  return { saved, clock, asked, make, a: make() };
}
const job = (a, key) => a.view().jobs.find((j) => j.key === key);

test('each job picks its own products', () => {
  assert.ok(!DUE.prices(cmp('A'), T0) && DUE.prices(cmp('A', { hours: 30 }), T0));
  assert.ok(!DUE.prices(cmp('A', { hours: 30, myntra: { status: 'no_match' } }), T0), 'nothing proven, no price to refresh');
  const none = { myntra: { status: 'no_match' } };
  assert.ok(!DUE.matches(cmp('A', { hours: 48, ...none }), T0) && DUE.matches(cmp('A', { hours: 24 * 8, ...none }), T0));
  assert.ok(DUE.matches(cmp('A', { hours: 2, myntra: { status: 'blocked' } }), T0), 'a shop that did not answer is asked again soon');
  assert.ok(!DUE.matches(cmp('A', { hours: 24 * 30, myntra: pair(1, 1, { verification: { level: 'review' } }) }), T0), 'a pair waiting for a person is left alone');
  assert.ok(DUE.charts(cmp('A', { myntra: pair(900, 1, { detailAvailable: false }) }), T0) && !DUE.charts(cmp('A'), T0));
});

test('a run reads what is due, counts it and plans the next', async () => {
  const { a, clock, asked, saved } = setup([cmp('OLD', { hours: 30 }), cmp('NEW')], (id, now) => ({ ...cmp(id, { myntra: pair(800, 0) }), matchedAt: new Date(now).toISOString() }), { name: 'run' });
  assert.equal(await a.tick(), null, 'nothing at the moment it starts');
  clock.now += 11 * 60_000;
  assert.equal(await a.tick(), 'prices');
  assert.deepEqual(asked, ['OLD']);
  assert.equal(saved.get('OLD').competitors.myntra.product.price, 800);
  const { lastRun, state, nextRunAt } = job(a, 'prices');
  assert.deepEqual([state, lastRun.result, lastRun.checked, lastRun.updated, lastRun.review], ['idle', 'done', 1, 1, 0]);
  assert.equal(Date.parse(nextRunAt) - Date.parse(lastRun.startedAt), 24 * H);
  assert.equal(a.view().history[0].key, 'prices');
});

test('a shop that refuses pauses the job, keeps what was known, and is asked again after a wait', async () => {
  const old = Array.from({ length: 8 }, (_, i) => cmp(`P${i}`, { hours: 30 + i }));
  let refusing = true;
  const { a, clock, asked, saved } = setup(old, (id) => cmp(id, { hours: 0, myntra: refusing ? { status: 'blocked' } : pair(850, 0) }), { name: 'pause' });
  clock.now += 11 * 60_000;
  await a.tick();
  let j = job(a, 'prices');
  assert.deepEqual([j.state, j.paused.reason, j.paused.shop, j.progress.done, asked.length], ['paused', 'blocked', 'myntra', 0, 5]);
  assert.equal(saved.get('P7').competitors.myntra.product.price, 900, 'the earlier answer stays');
  assert.ok(Date.parse(saved.get('P7').competitors.myntra.product.priceAt) < T0 - 24 * H, 'with its own date');
  clock.now += 30 * 60_000;
  await a.tick();
  assert.equal(job(a, 'prices').state, 'paused');
  assert.equal(asked.length, 5, 'not asked during the wait');
  refusing = false;
  clock.now += H;
  await a.tick();
  j = job(a, 'prices');
  assert.deepEqual([j.state, j.lastRun.checked, j.lastRun.updated], ['idle', 8, 8]);
});

test('a restart goes on with the products that were left; an import comes first', async () => {
  let busy = false;
  const s = setup(Array.from({ length: 4 }, (_, i) => cmp(`R${i}`, { hours: 40 - i })), (id, now, n) => { if (n === 2) busy = true; return cmp(id, { hours: 0 }); }, { name: 'restart', busy: () => busy });
  s.clock.now += 11 * 60_000;
  await s.a.tick();
  assert.deepEqual(s.asked, ['R0', 'R1'], 'stopped for the import');
  assert.equal(await s.a.tick(), null);
  busy = false;
  const next = s.make();
  assert.deepEqual(job(next, 'prices').progress, { done: 2, total: 4 });
  await next.tick();
  assert.deepEqual(s.asked, ['R0', 'R1', 'R2', 'R3']);
});

test('an unanswered shop never replaces what it said before; a real answer does', () => {
  const before = cmp('K', { hours: 30 });
  assert.equal(keepAnswers(before, cmp('K', { myntra: { status: 'error' } })).summary.matchedCount, 1);
  assert.equal(keepAnswers(before, cmp('K', { myntra: { status: 'no_match' } })).competitors.myntra.status, 'no_match');
});
