// One file, uploaded once: everything else happens by itself, through the real
// server. The shops are stand-ins in this process, with made-up answers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

const N = 40, KINDS = ['both', 'slim', 'nofit', 'relaxed', 'review', 'none', 'silent', 'gone'];
const kind = (i) => KINDS[i % KINDS.length], idOf = (i) => `MP${String(900_000_000_000 + i).padStart(15, '0')}`;
const ajioListing = (i) => `${460_000_000 + i}_blue`;
const dir = mkdtempSync(join(tmpdir(), 'pl-run-'));
Object.assign(process.env, { CACHE_DIR: dir, CATALOG_DIR: dir, REDIS_URL: '', API_TOKEN: 't'.repeat(40), AUTH_SECRET: 's'.repeat(40), GARMENT_VERIFY: 'false',
  PACE_RATE: '100000', PACE_BURST: '100000', PACE_MIN_GAP: '0', PACE_JITTER: '1', SWEEP_RETRY_BUDGET_MIN: '0.01', IMPORT_CONCURRENCY: '8', FETCH_RETRIES: '0' });
// A reviewer's "same" stands for the photo proof, which needs real photos.
const same = (i, platform, listing, candidateId) => ({ cliqId: idOf(i), platform, candidateId, listing, verdict: 'same', at: new Date().toISOString() });
writeFileSync(join(dir, 'verdicts.json'), JSON.stringify(Array.from({ length: N }, (_, i) => i).filter((i) => ['both', 'slim', 'nofit', 'relaxed'].includes(kind(i)))
  .flatMap((i) => [same(i, 'ajio', ajioListing(i), `${460_000_000 + i}001`), ...(kind(i) === 'both' ? [same(i, 'myntra', String(30_000_000 + i), String(30_000_000 + i))] : [])])));

const FIT = { slim: 'Slim Fit ', both: 'Slim Fit ', relaxed: 'Relaxed Fit ' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const u = String(input?.url ?? input), host = new URL(u).hostname;
  if (host.endsWith('tatacliq.com')) {
    if (u.includes('/sizeGuide')) return json({ status: 'fail' });
    const i = Number(/mp(\d{12,})/i.exec(u)?.[1]) - 900_000_000_000;
    if (!(i >= 0) || kind(i) === 'gone') return json({ status: 'FAILURE' }, 404);
    return json({ productName: `Style${i} ${FIT[kind(i)] ?? ''}Blue Shirt`, brandName: 'Acme', productColor: 'Blue', mrpPrice: { doubleValue: 2000 }, winningSellerPrice: { doubleValue: 1000 + i }, categoryHierarchy: [{ category_name: "Men's Clothing" }], galleryImagesList: [], seo: {} });
  }
  const i = Number(/style(\d+)/i.exec(decodeURIComponent(u))?.[1] ?? NaN);
  if (host.endsWith('ajio.com')) {
    if (kind(i) === 'silent') throw new Error('stand-in: no answer');
    const has = ['both', 'slim', 'nofit', 'relaxed', 'review'].includes(kind(i));
    return json({ pagination: { totalCount: has ? 1 : 0, totalPages: 1 }, products: has ? [{ code: `${460_000_000 + i}001`, brandName: 'Acme', name: `Style${i} ${FIT[kind(i)] ?? ''}Shirt`, segmentNameText: 'Men', brickNameText: 'Shirts',
      wasPriceData: { value: 2000 }, price: { value: 900 }, url: `/acme/p/${ajioListing(i)}`, fnlColorVariantData: { colorGroup: ajioListing(i) } }] : [] });
  }
  if (host.endsWith('myntra.com')) {
    const page = /\/(300000\d\d)\/buy/.exec(u)?.[1];
    if (page) {
      const size = (label, chest) => ({ label, available: label !== 'L', measurements: [{ name: 'Chest', value: String(chest), unit: 'Inches', measurementType: 'GARMENT' }, { name: 'Front Length', value: String(chest - 11), unit: 'Inches', measurementType: 'GARMENT' }] });
      return new Response(`<script>window.__myx = ${JSON.stringify({ pdpData: { name: 'Shirt', brand: { name: 'Acme' }, articleAttributes: { Fabric: 'Cotton', Fit: 'Slim Fit', 'Wash Care': 'Machine Wash' }, price: { mrp: 2000, discounted: 950 }, sizes: [size('S', 38), size('M', 40), size('L', 42)], flags: { outOfStock: false } } })}</script>`);
    }
    const has = kind(i) === 'both';
    const found = has ? [{ productId: 30_000_000 + i, brand: 'Acme', productName: `Acme Men Style${i} Slim Fit Shirt`, primaryColour: 'Blue', gender: 'Men', articleType: 'Shirts', mrp: 2000, price: 950, sizes: 'S,M,L', landingPageUrl: `shirts/acme/style${i}/${30_000_000 + i}/buy`, images: [] }] : [];
    return u.includes('/gateway/') ? json({ totalCount: found.length, products: found, hasNextPage: false }) : new Response(`<script>window.__myx = ${JSON.stringify({ searchData: { results: { totalCount: found.length, products: found } } })}</script>`);
  }
  return new Response('', { status: 404 });
};

let app, call, job, book;
before(async () => {
  const { build } = await import('../src/server.mjs');
  const { setupCodeIfNeeded } = await import('../src/routes/auth.mjs');
  app = await build();
  await app.ready();
  const H = { authorization: `Bearer ${process.env.API_TOKEN}`, 'x-pricelens-ip': '10.0.0.1' };
  const made = await app.inject({ method: 'POST', url: '/api/auth/setup', headers: H, payload: { code: setupCodeIfNeeded(), email: 'o@example.com', name: 'Owner', password: 'correct horse battery staple' } });
  const session = made.json().session?.token ?? made.json().token ?? made.json().session;
  call = (method, url, payload, type) => app.inject({ method, url, headers: { ...H, 'x-pricelens-session': session, ...(type && { 'content-type': type }) }, payload });
});
after(async () => { globalThis.fetch = realFetch; await app.close(); (await import('../src/cache/persistence.mjs')).persistence.close(); });

test('a file goes in, and the finished Excel comes out with nothing pressed in between', async () => {
  const file = ['Listing ID', ...Array.from({ length: N }, (_, i) => idOf(i))].join('\n');
  const up = await call('POST', '/api/import?filename=june.csv', file, 'text/csv');
  assert.equal(up.statusCode, 202, up.body);
  for (let n = 0; n < 600; n++) {
    job = (await call('GET', `/api/import/${up.json().id}`)).json();
    if (!['queued', 'running'].includes(job.status)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.deepEqual([job.status, job.matched, job.review, job.noMatch, job.notChecked, job.failed], ['done', 20, 5, 5, 5, 5]);
  const x = await call('GET', `/api/import/${job.id}/export.xlsx`);
  assert.equal(x.statusCode, 200);
  book = new ExcelJS.Workbook();
  await book.xlsx.load(x.rawPayload);
  assert.deepEqual(book.worksheets.map((w) => w.name), ['Summary', 'csv', 'Details', 'Size Charts', 'Filled and missing']);
});

test('every Ajio product has a chart or a place in the review list, and says where the chart comes from', async () => {
  const c = job.completeness.sites.ajio.fields.chart;
  assert.deepEqual([c.filled, c.otherSource, c.missing, c.reasons], [0, 10, 10, { no_chart: 10 }]);
  const sheet = book.getWorksheet('Size Charts'), head = sheet.getRow(1).values, at = (h) => head.indexOf(h), sources = {};
  sheet.eachRow((r, n) => { if (n > 1) sources[r.getCell(at('Source of the Ajio chart')).value] = (sources[r.getCell(at('Source of the Ajio chart')).value] ?? 0) + 1; });
  assert.deepEqual(sources, { 'Same product on Myntra': 30, 'Brand chart, from 5 Myntra listings': 30 });
  sheet.eachRow((r, n) => { if (n > 1) assert.equal(r.getCell(at('Ajio (in)')).value, null, "never in Ajio's own column"); });
  const review = (await call('GET', '/api/review/items')).json();
  assert.deepEqual(review.counts, { match: 5, conflict: 0, chart: 2 });
});

test('no cell of the details is empty without a reason, and the counts add up', () => {
  const sheet = book.getWorksheet('Details');
  let rows = 0;
  sheet.eachRow((r, n) => {
    if (n === 1) return;
    rows++;
    const cells = Array.from({ length: 10 }, (_, k) => r.getCell(5 + k).value);
    if (/^(No match found|Waiting for review|The shop did not answer)$/.test(cells[0])) return;
    assert.ok(cells.every((v) => v != null && v !== ''), `row ${n}: ${JSON.stringify(cells)}`);
  });
  assert.equal(rows, 35 * 3);
  for (const s of Object.values(job.completeness.sites)) for (const f of Object.values(s.fields)) assert.equal(f.filled + f.otherSource + f.missing, s.products);
  const f = job.completeness.sites.ajio.fields.fabric;
  assert.deepEqual([f.filled, f.otherSource, f.reasons], [0, 5, { not_in_search: 15 }]);
});

test('the review list takes an answer to each kind, and the item goes', async () => {
  const list = async () => (await call('GET', '/api/review/items')).json();
  const items = (await list()).items, answer = (id, a) => call('POST', '/api/review/items/answer', { id, answer: a });
  const chart = items.find((i) => i.kind === 'chart' && i.group.fit === 'relaxed'), pair = items.find((i) => i.kind === 'match');
  assert.deepEqual([chart.issue, chart.products], ['chart_missing', 5]);
  assert.equal((await answer(chart.id, 'maybe')).statusCode, 400);
  assert.equal((await answer(chart.id, 'none_needed')).json().ok, true);
  assert.equal((await answer(pair.id, 'same')).json().ok, true);
  assert.equal((await answer(pair.id, 'same')).statusCode, 404, 'already answered');
  assert.deepEqual((await list()).counts, { match: 4, conflict: 0, chart: 1 });
  assert.equal((await call('GET', '/api/browse?ajioChart=missing')).json().total, 6);
});

test('two files that disagree make one question, and the source chosen is used from then on', async () => {
  const send = (source, price) => call('POST', `/api/data-files?kind=supplier&confirm=true&filename=${source}.csv&source=${source}`,
    `Ajio link,Selling price,MRP,Read at\nhttps://www.ajio.com/acme/p/${ajioListing(1)},${price},2000,${new Date(Date.now() - 60_000).toISOString()}`, 'text/csv');
  assert.equal((await send('Alpha', 700)).statusCode, 201);
  assert.equal((await send('Beta', 750)).statusCode, 201);
  const item = (await call('GET', '/api/review/items?kind=conflict')).json().items[0];
  assert.equal(item.field, 'price');
  assert.ok(item.answers.some((a) => a.value === 'Beta') && item.answers.some((a) => a.value === 'Alpha'));
  assert.equal((await call('POST', '/api/review/items/answer', { id: item.id, answer: 'Beta' })).json().ok, true);
  assert.equal((await call('GET', '/api/review/items')).json().counts.conflict, 0);
  assert.equal((await call('GET', `/api/browse?q=${idOf(1)}`)).json().items[0].prices.ajio, 750);
});

test('the automatic jobs have a page', async () => {
  const a = (await call('GET', '/api/automation')).json();
  assert.deepEqual(a.jobs.map((j) => [j.key, j.state]), [['prices', 'off'], ['matches', 'off'], ['charts', 'off']]);
  assert.deepEqual(a.history, []);
});
