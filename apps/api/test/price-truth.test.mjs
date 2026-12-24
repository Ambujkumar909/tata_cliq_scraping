// The prices, counts and results a user acts on: read today, proven, and never
// "not listed" when nobody answered. Shops are replaced by a local stand-in.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-truth-'));
Object.assign(process.env, { CATALOG_DIR: process.env.CACHE_DIR, PACE_RATE: '1000', PACE_BURST: '1000', PACE_MIN_GAP: '0', PACE_JITTER: '1',
  GARMENT_VERIFY: 'false', SWEEP_RETRY_BUDGET_MIN: '0.001', IMPORT_PAUSE_AFTER: '5' });

let cliq = 1000, ajio = 900, down = false;
const json = (o) => new Response(JSON.stringify(o), { status: 200 });
const page = (u) => ({ productName: u.includes('MP2') ? 'Zorro Mens Red Checked Shirt' : 'Acme Mens Blue Slim Fit Jeans', brandName: u.includes('MP2') ? 'Zorro' : 'Acme', productColor: 'Blue', mrpPrice: { doubleValue: 2000 }, winningSellerPrice: { doubleValue: cliq },
  categoryHierarchy: [{ category_name: "Men's Clothing" }], galleryImagesList: [], seo: {} });
globalThis.fetch = async (u) => {
  u = String(u);
  const host = new URL(u).hostname;
  if (u.includes('/sizeGuide')) return json({ status: 'fail' });
  if (host.includes('tatacliq')) return json(page(u));
  if (down) throw new Error('network down');
  if (host.includes('ajio')) return json({ pagination: { totalCount: 1, totalPages: 1 }, products: [{ code: '460000001001', brandName: 'Acme', name: 'Men Slim Fit Jeans', segmentNameText: 'Men', brickNameText: 'Jeans',
    wasPriceData: { value: 2000 }, price: { value: ajio }, url: '/acme/p/460000001_blue', fnlColorVariantData: { colorGroup: '460000001_blue' },
    extraImages: [{ images: [{ format: 'product', url: 'https://assets.ajio.com/1.jpg' }] }] }] });
  if (host.includes('myntra')) return new Response('<script>window.__myx = {"searchData":{"results":{"totalCount":0,"products":[]}}}</script>', { status: 200 });
  return new Response('', { status: 404 });
};

let store, resolveOrFetchAnchor, matchAnchor, summarize, importJobs, toExportRow, readFresh, buildReport, priceFreshness;
before(async () => {
  ({ store } = await import('../src/store.mjs'));
  ({ resolveOrFetchAnchor } = await import('../src/lib/anchor.mjs'));
  ({ matchAnchor } = await import('../src/matching/matcher.mjs'));
  ({ summarize } = await import('../src/matching/proof.mjs'));
  ({ importJobs } = await import('../src/import/jobs.mjs'));
  ({ toExportRow } = await import('../src/export/rows.mjs'));
  ({ readFresh } = await import('../src/cache/fetch-cache.mjs'));
  ({ buildReport } = await import('../src/matching/report.mjs'));
  ({ priceFreshness } = await import('../src/lib/freshness.mjs'));
  await store.load();
});
const run = async (id, fresh) => {
  const { anchor } = await resolveOrFetchAnchor(id);
  const cmp = await (fresh ? readFresh(() => matchAnchor(anchor)) : matchAnchor(anchor));
  store.setComparison(id, cmp);
  return cmp;
};

test('a refresh shows the price each shop asks now', async () => {
  cliq = 1000; ajio = 900;
  const first = await run('MP000000000000001');
  assert.equal(first.anchor.price, 1000);
  assert.equal(first.competitors.ajio.product.price, 900);
  const { categoryPath, gender, images, discountPercent } = first.competitors.ajio.product;
  assert.deepEqual([categoryPath, gender, images, discountPercent], [['Men', 'Jeans'], 'men', ['https://assets.ajio.com/1.jpg'], 55], 'what the search listing carries reaches the comparison');
  assert.equal(first.competitors.ajio.content.imageCount, 1);
  cliq = 700; ajio = 650;
  const next = await run('MP000000000000001', true);
  assert.equal(next.anchor.price, 700, "Tata CLiQ's own price");
  assert.equal(next.competitors.ajio.product.price, 650, "Ajio's, past the saved search answer");
  assert.equal(next.summary.prices.tatacliq, 700);
  assert.equal(store.byId.get('MP000000000000001').price, 700, 'the catalogue follows');
});

test('a reused search answer keeps the time its price was read', async () => {
  const a = await run('MP000000000000001');
  const at = a.competitors.ajio.product.priceAt;
  await new Promise((r) => setTimeout(r, 15));
  const b = await run('MP000000000000001');
  assert.equal(b.competitors.ajio.product.priceAt, at);
  assert.ok(Date.parse(b.anchor.priceAt) > Date.parse(at), 'the product page itself was read again');
});

test('an old price, or one of unknown age, is out of date', () => {
  const now = Date.now();
  assert.equal(priceFreshness(500, new Date(now - 3600_000).toISOString()).priceOutdated, false);
  assert.equal(priceFreshness(500, new Date(now - 30 * 3600_000).toISOString()).priceOutdated, true);
  assert.equal(priceFreshness(500, null, null).priceOutdated, true);
  assert.equal(priceFreshness(null, null).priceOutdated, false, 'no price has no age');
});

test('a pair waiting for review is a match nowhere', () => {
  const competitors = { myntra: { status: 'matched', score: 0.9, matchType: 'NEEDS REVIEW', verification: { level: 'review', score: 0.87 }, product: { id: '1', price: 600, url: 'u' } }, ajio: { status: 'no_match' } };
  const cmp = { anchor: { id: 'X', price: 1000, mrp: 2000, brand: 'A', title: 'A jeans' }, matchedAt: new Date().toISOString(), competitors, summary: summarize(1000, competitors) };
  assert.equal(cmp.summary.matchedCount, 0);
  assert.equal(cmp.summary.reviewCount, 1);
  assert.deepEqual(cmp.summary.prices, { tatacliq: 1000 });
  store.comparisons.set('X', cmp);
  assert.ok(!store.insights().undercuts.some((x) => x.id === 'X'));
  assert.equal(store.savedReports().items.find((r) => r.id === 'X').outcome, 'review');
  assert.equal(toExportRow(cmp).matchedCount, 0);
  const report = buildReport(cmp);
  assert.equal(report.decision.posture, 'unknown');
  assert.equal(report.header.matchType, 'NEEDS REVIEW');
  competitors.myntra.verification.level = 'human';
  assert.equal(summarize(1000, competitors).matchedCount, 1, 'confirmed by a person, it counts');
  store.comparisons.delete('X');
});

test('a shop that does not answer is not "not listed", and is asked again', async () => {
  down = true;
  for (const mrp of [2000, null]) {
    const cmp = await matchAnchor({ id: `MPDOWN${mrp}`, brand: 'Zeta', title: 'Zeta Mens Red Shirt', mrp, price: 500, image: null });
    for (const shop of ['myntra', 'ajio']) {
      assert.equal(cmp.competitors[shop].status, 'error', shop);
      assert.equal(cmp.competitors[shop].reason, 'shop_unreachable');
      assert.match(toExportRow(cmp).competitors[shop].statusLabel, /^Not checked/);
    }
    assert.equal(cmp.summary.outcome, 'not_checked');
    store.comparisons.set(cmp.anchor.id, { ...cmp, matchedAt: new Date(Date.now() - 20 * 60_000).toISOString() });
    assert.equal(await store.getFreshComparison(cmp.anchor.id), null);
    store.comparisons.delete(cmp.anchor.id);
  }
  down = false;
});

const sheet = (n, from) => ({ rowsScanned: n, linksFound: n, duplicates: 0, total: n, items: Array.from({ length: n }, (_, i) => ({ id: `MP${from}${String(i).padStart(6, '0')}`, sheet: 's', row: i + 1, sourceRows: [{ sheet: 's', row: i + 1 }], hints: {} })) });
const settled = async (job) => { for (let i = 0; i < 400 && importJobs.running.has(job.id); i++) await new Promise((r) => setTimeout(r, 25)); };
const sum = (j) => j.matched + j.review + j.noMatch + j.notChecked + j.failed;

test('an import stopped and resumed finishes, with one result per product', async () => {
  const job = importJobs.create({ filename: 't.xlsx', parsed: sheet(24, '100000000') });
  importJobs.start(job.id);
  await new Promise((r) => setTimeout(r, 20));
  importJobs.cancel(job.id); importJobs.resume(job.id);
  await settled(job);
  assert.equal(job.status, 'done');
  assert.equal(job.done, 24);
  assert.equal(sum(job), 24);
});

test('a shop refusing product after product pauses the import, and nothing is lost', async () => {
  down = true;
  const job = importJobs.create({ filename: 't2.xlsx', parsed: sheet(20, '200000000') });
  importJobs.start(job.id);
  await settled(job);
  assert.equal(job.status, 'paused');
  assert.match(job.note, /did not answer/);
  assert.equal(sum(job), job.done);
  assert.equal(job.items.filter((i) => i.state === 'pending').length + job.done, 20);
  down = false;
  importJobs.resume(job.id);
  await settled(job);
  assert.equal(job.status, 'done');
  assert.equal(job.done, 20);
  assert.equal(sum(job), 20);
});
