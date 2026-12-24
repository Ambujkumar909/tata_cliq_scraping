// The product list: what a filter finds, and that every count beside an option
// is exactly what ticking it would show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-browse-'));
const { browse, SORTS } = await import('../src/browse.mjs');

const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const chart = { dimensions: ['Chest'], units: ['inch'], table: [{ size: 'M', measurements: { Chest: { inch: 40 } }, basis: { Chest: 'garment' } }] };
function product(id, { brand = 'Acme', title = 'Blue Shirt', price = 1000, rival = 900, level = 'verified', status = 'matched', hours = 1, ...a } = {}) {
  const pair = (k) => (status === 'matched' ? { status, matchType: 'DITTO SKU', score: 0.9, verification: { level }, attributes: {}, product: { id: `${k}${id}`, url: `https://www.ajio.com/x/p/${id}_blue`, brand, title, price: rival, mrp: 2000, priceAt: ago(hours) } } : { status });
  return { matchedAt: ago(hours), summary: { prices: {}, matchedCount: 0 }, competitors: { ajio: pair('a'), myntra: { status: 'no_match' } },
    anchor: { id, brand, title: `${brand} ${title}`, color: 'Blue', gender: 'men', categoryPath: ['Men', 'Shirts'], price, mrp: 2000, discountPercent: 50, priceAt: ago(hours), sizes: ['M'], inventory: [{ size: 'M', available: true }], inStock: true, sizeGuide: chart, ...a } };
}
const ALL = [
  product('A1'), product('A2', { brand: 'ACME', rival: 1200 }), product('A3', { level: 'review' }), product('A4', { status: 'error' }),
  product('B1', { brand: 'Zorro', title: 'Red Jeans', color: 'Crimson', gender: 'women', categoryPath: ['Women', 'Jeans'], rival: 400, hours: 60 }),
  product('B2', { brand: 'Zorro', status: 'no_match', color: null, title: 'Kurta', inStock: null, price: null, categoryPath: [] }),
];
const ids = (r) => r.items.map((i) => i.id);
const count = (r, g, v) => r.facets[g].find((o) => o.value === v)?.count ?? 0;

test('a count is what ticking that option would show, in every group and under any filters', () => {
  for (const q of [{}, { brand: 'acme' }, { gender: 'men', result: 'matched,review' }, { q: 'zorro', maxPrice: '1500' }]) {
    const r = browse(ALL, q);
    for (const [g, options] of Object.entries(r.facets)) for (const o of options) {
      assert.equal(browse(ALL, { ...q, [g]: o.value }).total, o.count, `${JSON.stringify(q)} + ${g}=${o.value}`);
    }
  }
});

test('two spellings of a brand are one option; a colour name goes to its family', () => {
  const r = browse(ALL, {});
  assert.deepEqual(r.facets.brand.map((b) => [b.value, b.count]), [['acme', 4], ['zorro', 2]]);
  assert.equal(count(r, 'color', 'red'), 1);
  assert.equal(count(r, 'color', 'none'), 1, 'unknown is its own option, not another colour');
});

test('results: a pair waiting for review has no price, an outage is not "not sold there"', () => {
  const r = browse(ALL, {});
  assert.deepEqual(['matched', 'review', 'not_checked', 'no_match'].map((v) => count(r, 'result', v)), [3, 1, 1, 1]);
  assert.equal(browse(ALL, { result: 'review' }).items[0].prices.ajio, null);
  assert.deepEqual(ids(browse(ALL, { position: 'undercut' })), ['B1', 'A1'], 'largest gap first');
  assert.deepEqual(ids(browse(ALL, { flag: 'price_out_of_date' })), ['B1']);
});

test('sorting puts missing values last both ways, and pages do not overlap', () => {
  for (const sort of ['price_low', 'price_high']) assert.equal(ids(browse(ALL, { sort })).at(-1), 'B2');
  const pages = [1, 2, 3].flatMap((page) => ids(browse(ALL, { page, pageSize: 2, sort: 'brand' })));
  assert.deepEqual([...pages].sort(), ALL.map((c) => c.anchor.id).sort());
  for (const sort of Object.keys(SORTS)) assert.equal(browse(ALL, { sort }).items.length, ALL.length);
});

test('one-click views count everything; an upload is a filter; nonsense in the query is ignored', () => {
  const batches = [{ id: 'imp1', label: 'june.xlsx', products: new Set(['A1', 'B1']) }];
  const r = browse(ALL, { batch: 'imp1', sort: 'constructor', page: '-3', pageSize: 'x', minPrice: 'abc', planet: 'mars' }, batches);
  assert.equal(r.total, 2);
  assert.equal(r.sort, 'attention');
  assert.equal(r.facets.batch.find((b) => b.value === 'imp1').label, 'june.xlsx');
  assert.equal(r.views.find((v) => v.value === 'undercut').count, 2);
  assert.equal(r.views.find((v) => v.value === 'charts_to_add').count, 3);
});

test('a product matched on one shop and waiting on the other is in both lists', () => {
  const mixed = product('M1');
  mixed.competitors.myntra = { status: 'matched', matchType: 'DITTO SKU', score: 0.8, verification: { level: 'review' }, attributes: {}, product: { id: '9', url: 'https://www.myntra.com/9', price: 700 } };
  const r = browse([mixed, product('M2')], {});
  assert.equal(count(r, 'result', 'review'), 1);
  assert.equal(count(r, 'result', 'matched'), 2);
  assert.equal(r.views.find((v) => v.value === 'review').count, 1);
});

test('an option with a comma in its name can be picked, alone or with others', () => {
  const tops = product('T1', { categoryPath: ['Women', 'Tops, Tees & Shirts'] }), other = product('T2', { categoryPath: ['Women', 'Tops'] });
  assert.deepEqual(ids(browse([tops, other], { subCategory: 'Tops, Tees & Shirts' })), ['T1']);
  assert.equal(browse([tops, other], { subCategory: ['Tops, Tees & Shirts', 'Tops'] }).total, 2);
  assert.equal(browse([tops, other], { result: 'matched,review' }).total, 2, 'a plain comma-separated list still works');
});
