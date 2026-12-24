// The size chart of an Ajio product when Ajio's own is not at hand: which
// chart is used, that it always says where it comes from, and that it is never
// passed off as Ajio's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-brand-'));
const { ajioChartOf, chartRoutes, learnChart, measureBrandCharts } = await import('../src/matching/brand-charts.mjs');
const { missingCharts, sizeChartOf } = await import('../src/matching/chart-store.mjs');
const { chartIsMissing } = await import('../src/matching/brand-charts.mjs');
const { completeness, fieldsOf } = await import('../src/export/fields.mjs');

const guide = (rows, basis = 'garment', name = 'Chest') => ({ dimensions: [name], units: ['inch'], table: Object.entries(rows).map(([size, inch]) => ({ size, brandSize: size, measurements: { [name]: { inch } }, basis: { [name]: basis } })) });
const M = { S: 38, M: 40, L: 42 };
let n = 0;
function product({ brand = 'Acme', title = 'Men Slim Fit Shirt', myntra = null, ajio = true, level = 'verified', gender = 'men', attributes = {} } = {}) {
  const id = `MP${++n}`;
  const pair = (site, sizeGuide) => ({ status: 'matched', verification: { level }, attributes: {}, product: { id: `${site}${n}`, url: `https://www.${site}.com/${brand}/p/${n}_blue`, brand, title: `${brand} ${title}`, gender, price: 900, mrp: 2000, sizeGuide } });
  return { matchedAt: new Date().toISOString(), summary: {}, anchor: { id, brand, title: `${brand} ${title}`, gender, price: 1000, attributes, sizeGuide: guide({ S: 38, M: 45 }) },
    competitors: { myntra: myntra ? pair('myntra', myntra) : { status: 'no_match' }, ajio: ajio ? pair('ajio', null) : { status: 'no_match' } } };
}
const learn = (...xs) => xs.forEach((x) => learnChart(product({ ajio: false, ...x })));

test('the same product on Myntra comes first, and says so', () => {
  const c = ajioChartOf(product({ brand: 'Twin', myntra: guide(M) }));
  assert.deepEqual([c.route, c.via, c.source, c.ajioOwn], ['same_product', 'myntra_same', 'Same product on Myntra', false]);
  assert.deepEqual(c.sizes.map((s) => [s.size, s.measurements[0].cm]), [['S', 96.5], ['M', 101.6], ['L', 106.7]]);
  assert.equal(ajioChartOf(product({ brand: 'Twin', myntra: guide(M), level: 'review' })), null, 'nothing from a pair that is not proven');
});

test('a brand chart needs three listings that agree, of the same gender, category and fit', () => {
  learn({ myntra: guide(M) }, { myntra: guide(M) });
  assert.equal(ajioChartOf(product()).reason, 'too_few');
  learn({ myntra: guide({ S: 38.2, M: 40, L: 42 }) });
  const c = ajioChartOf(product());
  assert.deepEqual([c.route, c.via, c.listings, c.source], ['brand', 'myntra_brand', 3, 'Brand chart, from 3 Myntra listings']);
  assert.equal(ajioChartOf(product({ title: 'Men Regular Fit Shirt' })).route, 'missing', 'another fit');
  assert.equal(ajioChartOf(product({ title: 'Men Shirt' })).reason, 'no_key', 'fit not known');
  assert.equal(ajioChartOf(product({ title: 'Men Shirt', attributes: { fit: 'Slim' } })).route, 'brand', 'Tata CLiQ says the fit');
  assert.equal(ajioChartOf(product({ gender: 'women', title: 'Women Slim Fit Shirt' })).route, 'missing');
});

test('listings that disagree give no chart, and body and garment are never mixed', () => {
  learn(...[40, 41, 42, 43].map((x) => ({ brand: 'Mixed', myntra: guide({ M: x }) })));
  assert.equal(ajioChartOf(product({ brand: 'Mixed' })).reason, 'differ');
  learn({ brand: 'Both', myntra: guide(M) }, { brand: 'Both', myntra: guide(M) }, { brand: 'Both', myntra: guide({ S: 36, M: 38, L: 40 }, 'body') });
  assert.equal(ajioChartOf(product({ brand: 'Both' })).route, 'missing', 'two garment charts and one body chart are not three');
});

test('only numbers three listings give are shown; a size few of them list is left out', () => {
  learn({ brand: 'Edge', myntra: guide({ ...M, XL: 44 }) }, { brand: 'Edge', myntra: guide(M) }, { brand: 'Edge', myntra: guide(M) });
  assert.deepEqual(ajioChartOf(product({ brand: 'Edge' })).sizes.map((s) => s.size), ['S', 'M', 'L']);
});

test('a chart from Myntra never becomes an Ajio size difference or an Ajio chart in a count', () => {
  const cmp = product({ brand: 'Twin', myntra: guide(M) }), sc = sizeChartOf(cmp);
  assert.ok(!sc.platforms.includes('ajio') && sc.flags.every((f) => f.low !== 'ajio' && f.high !== 'ajio'));
  const x = completeness([cmp]).sites.ajio.fields.chart;
  assert.deepEqual([x.filled, x.otherSource, x.missing], [0, 1, 0]);
  assert.equal(fieldsOf(cmp).ajio.cells.chart.source, 'Same product on Myntra');
});

test('the missing list and the shares count only what no route fills', () => {
  const all = [product({ brand: 'Twin', myntra: guide(M) }), product(), product({ brand: 'Nobody' })];
  assert.deepEqual(chartRoutes(all), { products: 3, own: 0, same_product: 1, brand: 1, missing: 1 });
  assert.deepEqual(missingCharts(all, { stillMissing: chartIsMissing }).items.map((i) => i.brand), ['Nobody']);
});

test('a pair that is no longer proven takes its chart back', () => {
  const xs = [1, 2, 3].map(() => product({ brand: 'Gone', ajio: false, myntra: guide(M) }));
  xs.forEach(learnChart);
  assert.equal(ajioChartOf(product({ brand: 'Gone' })).route, 'brand');
  learnChart({ ...xs[0], competitors: { ...xs[0].competitors, myntra: { status: 'no_match' } } });
  assert.equal(ajioChartOf(product({ brand: 'Gone' })).route, 'missing');
});

test('hiding each chart and working it out again finds the wrong ones', () => {
  learn(...[0, 0, 0, 0].map(() => ({ brand: 'Test', title: 'Women Regular Fit Jeans', gender: 'women', myntra: guide({ 28: 30, 30: 32 }, 'garment', 'Waist') })));
  learn({ brand: 'Test', title: 'Women Regular Fit Jeans', gender: 'women', myntra: guide({ 28: 30, 30: 34 }, 'garment', 'Waist') });
  const r = measureBrandCharts(), wrong = r.wrong.filter((w) => w.key.startsWith('test|'));
  assert.equal(wrong.length, 1);
  assert.deepEqual([wrong[0].off, wrong[0].of], [1, 2]);
});

test('hip, waist and length for jeans, and ages for children, come through for every size, in stock or not', async () => {
  const { extractSizeGuide } = await import('../src/sources/myntra.mjs');
  const row = (label, m, available = true) => ({ label, available, measurements: Object.entries(m).map(([name, value]) => ({ name, value: String(value), unit: 'Inches', measurementType: 'GARMENT' })) });
  const jeans = extractSizeGuide({ sizes: [row('30', { Waist: 31, Hip: 38, 'Outseam Length': 41 }), row('32', { Waist: 33, Hip: 40, 'Outseam Length': 41.5 }, false)] });
  const c = ajioChartOf(product({ brand: 'Den', title: 'Men Bootcut Jeans', myntra: jeans }));
  assert.deepEqual(c.sizes.map((s) => [s.size, s.measurements.map((m) => m.name)]), [['30', ['Waist', 'Hip', 'Outseam']], ['32', ['Waist', 'Hip', 'Outseam']]]);
  const dress = extractSizeGuide({ sizes: [row('11-12Y', { Chest: 32, Waist: 28, Length: 36 }), row('3-4Y', { Chest: 23, Waist: 22, Length: 24 }, false)] });
  assert.deepEqual(ajioChartOf(product({ brand: 'Kid', title: 'Girls A-Line Dress', gender: 'girls', myntra: dress })).sizes.map((s) => s.size), ['3-4Y', '11-12Y'], 'youngest first');
});
