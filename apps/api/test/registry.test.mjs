import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-registry-'));
const { admits, rememberDitto, getRegistry, forgetDitto, rememberNoDitto, recentNoDitto, forgetNoDitto, suggestDitto } = await import('../src/matching/registry.mjs');
const c = { id: '42293150', url: 'https://www.myntra.com/42293150', brand: 'Allen Solly', title: 'Men Trousers', image: 'x.jpg', mrp: 4299 };

test('admission is stricter than verification', () => {
  assert.ok(admits({ level: 'verified', score: 0.973, dE: 1.2 }));
  assert.ok(admits({ level: 'verified', score: 0.90, dE: 0.3, via: 'same_photo' }));
  assert.ok(admits({ level: 'review', score: 0.88 }, { human: true }));
  assert.ok(!admits({ level: 'verified', score: 0.9447, dE: 1.6 }), 'Tommy Sonny: below the admission shape');
  assert.ok(!admits({ level: 'verified', score: 0.9556, dE: 8.3 }), 'AD by Arvind: colour shift');
  assert.ok(!admits({ level: 'verified', score: 0.97, dE: null }), 'no colour evidence');
  assert.ok(!admits({ level: 'review', score: 0.93, dE: 1 }));
  assert.ok(admits({ level: 'verified', score: 0.9259, dE: 5.1 }, { mrpGap: 0 }), 'Park Avenue: verified at the same MRP is kept');
  assert.ok(!admits({ level: 'verified', score: 0.9447, dE: 1.6 }, { mrpGap: 0.051 }), 'Tommy Sonny: a different MRP is not');
  assert.ok(!admits({ level: 'review', score: 0.93, dE: 1 }, { mrpGap: 0 }), 'review is never kept');
});

test('remember, persist, and forget on a reviewer DIFFERENT', async () => {
  await rememberDitto('MP1', 'myntra', c, { level: 'verified', score: 0.973, dE: 1.2 });
  assert.equal(getRegistry('MP1', 'myntra').id, '42293150');
  assert.equal(getRegistry('MP1', 'myntra').state, 'auto');
  const onDisk = JSON.parse(readFileSync(join(process.env.CACHE_DIR, 'registry.json'), 'utf8'));
  assert.equal(onDisk.length, 1);
  assert.equal(await rememberDitto('MP2', 'ajio', c, { level: 'verified', score: 0.9447, dE: 1.6 }), null);
  assert.equal(getRegistry('MP2', 'ajio'), null);
  await forgetDitto('MP1', 'myntra');
  assert.equal(getRegistry('MP1', 'myntra'), null);
});

test('a reviewer SAME is remembered as human and stays human on re-verification', async () => {
  await rememberDitto('MP3', 'myntra', c, { level: 'review', score: 0.89 }, { human: true });
  assert.equal(getRegistry('MP3', 'myntra').state, 'human');
  await rememberDitto('MP3', 'myntra', c, { level: 'verified', score: 0.96, dE: 1 });
  assert.equal(getRegistry('MP3', 'myntra').state, 'human');
});

test('no-ditto memory: remembered, expires after NO_DITTO_DAYS, cleared by a ditto', async () => {
  const { rememberNoDitto, recentNoDitto } = await import('../src/matching/registry.mjs');
  await rememberNoDitto('MP9', 'ajio', { status: 'no_match', rejectedBy: 'not_ditto', nearest: { brand: 'X' } });
  const e = recentNoDitto('MP9', 'ajio');
  assert.equal(e.outcome.rejectedBy, 'not_ditto');
  assert.equal(recentNoDitto('MP9', 'ajio', Date.parse(e.checkedAt) + 8 * 86_400_000), null, 'expires after 7 days');
  await rememberDitto('MP9', 'ajio', c, { level: 'verified', score: 0.97, dE: 1 });
  assert.equal(recentNoDitto('MP9', 'ajio'), null, 'a remembered ditto clears the negative');
});

test('backfill seeds proven pairs from saved comparisons, once', async () => {
  const { backfillRegistry, getRegistry: get } = await import('../src/matching/registry.mjs');
  const saved = new Map([
    ['MPB1', { competitors: { myntra: { status: 'matched', product: { ...c, id: '111', url: 'https://www.myntra.com/111' }, verification: { level: 'verified', score: 0.97, dE: 1 } },
      ajio: { status: 'matched', product: { ...c, id: '222', url: 'https://www.ajio.com/x/p/222_blue' }, verification: { level: 'review', score: 0.9 } } } }],
    ['MPB2', { competitors: { ajio: { status: 'matched', product: { ...c, id: '333', url: 'https://www.ajio.com/x/p/333_red' }, verification: { level: 'human' } } } }],
  ]);
  assert.equal(await backfillRegistry(saved), 2, 'verified + reviewer SAME; the review item is not a ditto');
  assert.equal(get('MPB2', 'ajio').state, 'human');
  assert.equal(get('MPB1', 'ajio'), null);
  assert.equal(await backfillRegistry(saved), 0, 'idempotent');
});

test('a sibling listing (same hero photo) inherits the remembered ditto', async () => {
  const photo = 'https://img.tatacliq.com/images/i/MP7_1.jpeg';
  await rememberDitto('MP7', 'ajio', { ...c, id: '700_blue', url: 'https://www.ajio.com/x/p/700_blue' }, { level: 'verified', score: 0.97, dE: 1 }, { photo });
  assert.equal(getRegistry('MP8', 'ajio', photo).id, '700_blue', 'another size of the same style');
  assert.equal(getRegistry('MP8', 'myntra', photo), null, 'per platform');
  assert.equal(getRegistry('MP8', 'ajio', 'https://img.tatacliq.com/images/i/OTHER.jpeg'), null, 'a different photo is a different product');
  assert.equal(getRegistry('MP8', 'ajio'), null, 'no photo, no inheritance');
  await forgetDitto('MP7', 'ajio');
  assert.equal(getRegistry('MP8', 'ajio', photo), null, 'a reviewer DIFFERENT removes it for siblings too');
});

test('a clean "no ditto" is remembered for every size of the style (same hero photo)', async () => {
  const photo = 'https://img.tatacliq.com/images/i/MP20_1.jpeg';
  await rememberNoDitto('MP20', 'myntra', { status: 'no_match', query: 'nike women sandals' }, 'nike women sandals', photo);
  assert.equal(recentNoDitto('MP21', 'myntra', Date.now(), photo)?.asked, 'nike women sandals', 'a sibling size is answered from memory');
  assert.equal(recentNoDitto('MP21', 'ajio', Date.now(), photo), null, 'per platform');
  assert.equal(recentNoDitto('MP21', 'myntra'), null, 'no photo, no inheritance');
  assert.equal(recentNoDitto('MP21', 'myntra', Date.now() + 8 * 86_400_000, photo), null, 'and it still expires');
  await rememberDitto('MP22', 'myntra', { ...c, id: '99', url: 'https://www.myntra.com/99' }, { level: 'verified', score: 0.97, dE: 1 }, { photo });
  assert.equal(recentNoDitto('MP21', 'myntra', Date.now(), photo), null, 'a ditto found on any size clears it');
  await forgetNoDitto('MP20', 'myntra');
});

test('a pointed-at listing is looked at first, and never outranks a proven one', async () => {
  const hint = await suggestDitto('MP30', 'myntra', 'https://www.myntra.com/Trolley-Bag/Tommy+Hilfiger/x/35062259/buy?utm=1');
  assert.deepEqual([hint.id, hint.state, hint.url.endsWith('/35062259/buy')], ['35062259', 'hint', true]);
  assert.equal(getRegistry('MP30', 'myntra').id, '35062259', 'the refresh lane will probe it');
  assert.equal((await suggestDitto('MP31', 'ajio', 'https://www.ajio.com/puma-ferrari/p/469765305_white')).id, '469765305_white');
  assert.equal(await suggestDitto('MP32', 'myntra', 'https://www.myntra.com/tommy-hilfiger'), null, 'not a product page');
  await rememberDitto('MP33', 'myntra', c, { level: 'verified', score: 0.97, dE: 1 });
  assert.equal((await suggestDitto('MP33', 'myntra', 'https://www.myntra.com/x/999999/buy')).id, '42293150', 'a proven listing stays');
  assert.ok(!admits({ level: 'review', score: 0.9 }), 'and a hint is admitted to nothing by itself');
});
