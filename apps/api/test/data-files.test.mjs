// Ajio data that arrives as a file: every row is checked, nothing is
// overwritten without being shown, and the source and time stay on each value.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-files-'));
Object.assign(process.env, { CATALOG_DIR: process.env.CACHE_DIR, AUTH_DISABLED: 'true' });

let read, readTime, supplied, buildSuppliedTemplate, buildReport, toExportRow, sizeChartOf, charts, csvRows;
before(async () => {
  ({ readSuppliedFile: read, readTime } = await import('../src/import/supplied-read.mjs'));
  supplied = await import('../src/matching/supplied.mjs');
  ({ buildSuppliedTemplate } = await import('../src/import/supplied-template.mjs'));
  ({ buildReport } = await import('../src/matching/report.mjs'));
  ({ toExportRow } = await import('../src/export/rows.mjs'));
  charts = await import('../src/matching/chart-store.mjs');
  ({ sizeChartOf } = charts);
  ({ csvRows } = await import('../src/import/grid.mjs'));
});
beforeEach(async () => { for (const f of supplied.listFiles()) { await charts.removeChartsOfFile(f.id); await supplied.removeFile(f.id); } });

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const csv = (...lines) => Buffer.from(lines.join('\n'));
const HEAD = 'Ajio link,Selling price,MRP,Discount,Stock,Rating,Read at';
const LINK = 'https://www.ajio.com/acme/p/460000001_blue';
const guide = (chest) => ({ dimensions: ['Chest'], units: ['inch'], rows: 1, table: [{ size: 'M', measurements: { Chest: { inch: chest } }, basis: { Chest: 'garment' } }] });
const saved = ({ price = 900, priceAt = hoursAgo(1), level = 'verified', status = 'matched' } = {}) => {
  const competitors = { ajio: { status, matchType: 'EXACT MATCH', score: 0.95, verification: { level }, attributes: { fit: 'slim' }, detailAvailable: false,
    product: { id: '460000001001', url: LINK, brand: 'Acme', title: 'Acme Men Slim Fit Shirt', gender: 'men', price, mrp: 2000, discountPercent: 55, priceAt } } };
  return { matchedAt: hoursAgo(1), competitors, summary: { prices: { tatacliq: 1000, ajio: price }, matchedCount: 1 },
    anchor: { id: 'MP1', brand: 'Acme', title: 'Acme Mens Slim Fit Shirt', garment: 'shirt', gender: 'men', price: 1000, mrp: 2000, priceAt: hoursAgo(1), sizeGuide: guide(40), attributes: { fit: 'slim', fabricComposition: null } } };
};
const save = async (kind, buffer, source = 'Data Co', name = 'f.csv') => {
  const r = await read(buffer, name, kind);
  assert.equal(r.error, undefined, r.message);
  return supplied.saveSupplied({ kind, source, filename: name, counts: {} }, r.accepted);
};

test('each bad row is rejected on its own, with the reason in plain words', async () => {
  const r = await read(csv(HEAD,
    `${LINK},"₹1,199","₹1,999",40%,In stock,4.2,${hoursAgo(2)}`,
    `https://www.ajio.com/a/p/460000002_red,2500,1999,,,,${hoursAgo(2)}`,
    `https://www.ajio.com/a/p/460000003_red,1000,2000,20%,,,${hoursAgo(2)}`,
    `https://ajio.com.example.net/p/460000004_red,1000,2000,,,,${hoursAgo(2)}`,
    `https://www.ajio.com/a/p/460000005_red,1000,2000,,maybe,,${hoursAgo(2)}`,
    `https://www.ajio.com/a/p/460000006_red,1000,2000,,,,`,
    `https://www.ajio.com/a/p/460000007_red,1000,2000,,,,03/04/2026`,
    `https://www.ajio.com/a/p/460000008_red,$20,,,,,${hoursAgo(2)}`,
    `https://www.ajio.com/a/p/460000009_red,1000,2000,,,7,${hoursAgo(2)}`,
    `https://www.ajio.com/a/p/460000010_red,1000,2000,,,,${hoursAgo(-5)}`), 'x.csv', 'supplier');
  assert.equal(r.accepted.length, 1);
  assert.deepEqual(r.accepted[0].values, { price: 1199, mrp: 1999, discountPercent: 40, inStock: true, sizes: null, rating: 4.2, ratingCount: null });
  assert.deepEqual(r.rejected.map((x) => x.row), [3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const why = r.rejected.map((x) => x.reason);
  for (const [i, re] of [/higher than the MRP/, /does not fit the price and MRP, which make it 50%/, /not an Ajio product page/, /Stock is "maybe"/, /no "Read at" date/, /could be read two ways/, /not an amount in rupees/, /from 0 to 5/, /in the future/].entries()) assert.match(why[i], re);
});

test('two values for one product in one file are both refused, and an exact repeat is counted once', async () => {
  const at = hoursAgo(2);
  const r = await read(csv(HEAD, `${LINK},900,2000,,,,${at}`, `${LINK},900,2000,,,,${at}`, `${LINK},950,2000,,,,${at}`), 'x.csv', 'supplier');
  assert.equal(r.accepted.length, 0);
  assert.equal(r.repeated, 1);
  assert.deepEqual(r.rejected.map((x) => x.row), [2, 4]);
});

test('columns that are unclear or missing stop the file, and nothing is guessed', async () => {
  assert.equal((await read(csv('url,price,sale price,date', 'x,1,2,3'), 'x.csv', 'supplier')).error, 'columns_unclear');
  assert.equal((await read(csv('url,price,mrp', 'x,1,2'), 'x.csv', 'supplier')).error, 'read_time_missing');
  assert.equal((await read(csv('a,b', '1,2'), 'x.csv', 'supplier')).error, 'columns_not_found');
});

test('times without a zone are Indian time, from text or an Excel date', () => {
  assert.equal(readTime('2026-01-15 10:30'), '2026-01-15T05:00:00.000Z');
  assert.equal(readTime(new Date('2026-01-15T10:30:00Z')), '2026-01-15T05:00:00.000Z');
  assert.equal(readTime('15 Jan 2026 10:30 pm'), '2026-01-15T17:00:00.000Z');
  assert.equal(readTime('25/01/2026'), '2026-01-24T18:30:00.000Z');
  assert.throws(() => readTime('2026-02-31'));
});

test('a CSV cell may hold a comma, a quote and a line break', () => {
  assert.deepEqual(csvRows('\uFEFFa,"b, ""c""\nd"\r\n1,2'), [['a', 'b, "c"\nd'], ['1', '2']]);
});

test('the newest reading is shown with its source, sources that disagree are flagged, and taking a file back restores the rest', async () => {
  const cmp = saved({ price: 900, priceAt: hoursAgo(3) });
  assert.equal(supplied.withSupplied(cmp), cmp, 'nothing supplied: the same object');
  const file = await save('supplier', csv(HEAD, `${LINK},850,2000,,Out of stock,4.1,${hoursAgo(1)}`));
  const out = supplied.withSupplied(cmp), m = out.competitors.ajio;
  assert.equal(m.product.price, 850);
  assert.equal(m.product.inStock, false);
  assert.equal(m.product.sources.price.source, 'Data Co');
  assert.equal(out.summary.prices.ajio, 850, 'the headline price moves with it');
  assert.deepEqual(m.conflicts.map((c) => [c.field, c.values.map((v) => v.value)]), [['price', [850, 900]]]);
  assert.equal(cmp.competitors.ajio.product.price, 900, 'the saved comparison is untouched');
  const col = buildReport(cmp).columns.find((c) => c.key === 'ajio');
  assert.equal(col.sources.price.source, 'Data Co');
  assert.equal(toExportRow(cmp).competitors.ajio.price, 850);
  await supplied.removeFile(file.id);
  assert.equal(supplied.withSupplied(cmp).competitors.ajio.product.price, 900);
});

test('an older file never replaces a newer price, and an old price says so', async () => {
  await save('supplier', csv(HEAD, `${LINK},500,2000,,,,${hoursAgo(80)}`));
  const newer = supplied.withSupplied(saved({ priceAt: hoursAgo(1) }));
  assert.equal(newer.competitors.ajio.product.price, 900);
  assert.equal(newer.competitors.ajio.conflicts, undefined, 'days apart is a price change, not a disagreement');
  const older = toExportRow(saved({ priceAt: hoursAgo(200) })).competitors.ajio;
  assert.deepEqual([older.price, older.priceOutdated], [500, true]);
});

test('a file cannot turn an unproven pair into a match', async () => {
  await save('supplier', csv(HEAD, `${LINK},850,2000,,,,${hoursAgo(1)}`));
  const out = supplied.withSupplied(saved({ level: 'review' }));
  assert.equal(out.summary.matchedCount, 0);
  assert.equal(out.summary.prices.ajio, undefined);
  const none = saved({ status: 'no_match' });
  assert.equal(supplied.withSupplied(none), none);
});

test('the same source changing a value is reported before it is saved', async () => {
  await save('supplier', csv(HEAD, `${LINK},850,2000,,,,${hoursAgo(5)}`));
  const next = await read(csv(HEAD, `${LINK},700,2000,,,,${hoursAgo(1)}`), 'x.csv', 'supplier');
  assert.deepEqual(supplied.changesFrom('Data Co', next.accepted).map((c) => [c.row, c.field, c.from, c.to]), [[2, 'Selling price', 850, 700]]);
  assert.deepEqual(supplied.changesFrom('Another Co', next.accepted), []);
});

test('the brand form reads back: details, one chart from several rows, and its checks', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildSuppliedTemplate('brand'));
  const ws = wb.getWorksheet('Form');
  const heads = ws.getRow(6).values;
  const put = (row, o) => { for (const [k, v] of Object.entries(o)) ws.getRow(row).getCell(heads.indexOf(k)).value = v; };
  put(7, { 'Ajio product link *': LINK, 'Brand *': 'Acme', Gender: 'Men', Category: 'Shirt', Fit: 'Slim', Fabric: '98% Cotton, 2% Elastane', 'Wash care': 'Machine wash cold', Size: 'M', Unit: 'cm', 'Measured on': 'Garment', Chest: 101.6, Length: 74 });
  put(8, { Size: 'L', Chest: 106.7, Length: 76 });
  put(9, { 'Ajio product link *': 'https://www.ajio.com/a/p/460000002_red', 'Brand *': 'Acme', Fabric: '80% Cotton, 40% Polyester' });
  put(10, { 'Ajio product link *': 'https://www.ajio.com/a/p/460000003_red', 'Brand *': 'Acme', Category: 'Shirt', Size: 'M', Unit: 'cm', 'Measured on': 'Garment', Chest: 1016 });
  put(11, { 'Ajio product link *': 'https://www.ajio.com/a/p/460000004_red', 'Brand *': 'Acme', Category: 'Shirt', Size: 'M', Chest: 40 });
  const r = await read(Buffer.from(await wb.xlsx.writeBuffer()), 'form.xlsx', 'brand');
  assert.deepEqual(r.accepted.map((x) => [x.row, x.chart.rows.length]), [[7, 2]]);
  assert.match(r.rejected[0].reason, /adds up to 120%/);
  assert.match(r.rejected[1].reason, /can't be right/);
  assert.match(r.rejected[2].reason, /inches or cm/);

  const file = await supplied.saveSupplied({ kind: 'brand', source: 'Acme (brand file)', filename: 'form.xlsx', counts: {} }, r.accepted);
  const cmp = saved(), a = r.accepted[0];
  await charts.saveCharts([{ where: a, about: charts.chartKeyOf(cmp.competitors.ajio.product, cmp.anchor), read: a.chart }], { via: 'brand_file', fileId: file.id });
  const m = supplied.withSupplied(cmp).competitors.ajio;
  assert.equal(m.attributes.fabricComposition.primary, 'cotton');
  assert.equal(m.conflicts, undefined);
  const chart = sizeChartOf(cmp);
  assert.equal(chart.sources.ajio.via, 'brand_file');
  assert.equal(chart.rows.find((x) => x.size === 'M').cells['Chest|garment'].status, 'match', '101.6 cm is the 40 inches on Tata CLiQ');
  // A chart pasted from the page that says otherwise is a disagreement, not a replacement.
  const { readPastedChart } = await import('../src/matching/chart-paste.mjs');
  const pasted = await charts.saveChart(charts.listingOf(LINK), charts.chartKeyOf(cmp.competitors.ajio.product, cmp.anchor), readPastedChart({ text: 'Size\tChest (in)\nM\t44\nL\t46', basis: 'garment' }), null);
  assert.equal(charts.pastedChartFor('ajio', cmp.competitors.ajio.product, cmp.anchor).conflict, true);
  await charts.removeChart(pasted.id);
});

test('an empty form and its example sheet bring in nothing', async () => {
  for (const kind of ['brand', 'supplier']) {
    const r = await read(await buildSuppliedTemplate(kind), 'form.xlsx', kind);
    assert.deepEqual([r.error, r.sheet, r.rowsRead], [undefined, 'Form', 0]);
  }
});
