// Size charts: reading each shop's shape, lining the charts up, judging them,
// and the charts people paste in for Ajio. The shapes are the ones the readers
// document (the repo holds no recorded shop responses); the numbers are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-charts-'));
const { parseMeasurement, unitOf } = await import('../src/lib/format.mjs');
const { canonicalAxis, canonicalSize, compareSizeCharts } = await import('../src/matching/sizechart.mjs');
const { extractSizeGuide } = await import('../src/sources/myntra.mjs');
const { fetchCliqSizeGuide } = await import('../src/sources/tatacliq.mjs');
const { readPastedChart } = await import('../src/matching/chart-paste.mjs');
const { saveChart, removeChart, listingOf, chartKeyOf, pastedChartFor, sizeChartOf, missingCharts, listCharts } = await import('../src/matching/chart-store.mjs');

const guide = (rows, basis) => ({ table: rows.map(([size, m, more]) => ({ size, measurements: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'number' ? { inch: v } : v])), ...(basis ? { basis: Object.fromEntries(Object.keys(m).map((k) => [k, basis])) } : {}), ...more })) });
const cell = (sc, size, axis) => sc.rows.find((r) => r.size === size)?.cells[axis];

test('measurements: ranges, fractions, two units in one cell, nothing invented', () => {
  assert.deepEqual(parseMeasurement('32-34'), { value: 33, lo: 32, hi: 34 });
  assert.equal(parseMeasurement('38 1/2').value, 38.5);
  assert.equal(parseMeasurement('38½').value, 38.5);
  assert.equal(parseMeasurement('38 in (96.5 cm)', 'inch').value, 38);
  assert.equal(parseMeasurement('38 in (96.5 cm)', 'cm').value, 96.5);
  assert.equal(parseMeasurement(0), null, 'zero is an unset field');
  assert.equal(parseMeasurement('NA'), null);
  assert.deepEqual(['IN', 'Inches', '"', 'CMS', 'centimeters', ''].map(unitOf), ['inch', 'inch', 'inch', 'cm', 'cm', null]);
});

test('size names and measurement names', () => {
  assert.deepEqual(['XXL', '2XL', '3-4 Years', '3Y-4Y', 'Large', 'UK 7', '38.0', '1XL', 'Free Size'].map(canonicalSize), ['2XL', '2XL', '3-4Y', '3-4Y', 'L', '7', '38', 'XL', 'FREE']);
  assert.deepEqual(canonicalAxis('1. BUST (in inches)'), { axis: 'Chest', basis: 'garment' });
  assert.deepEqual(canonicalAxis('To Fit Waist (cm)'), { axis: 'Waist', basis: 'body' });
  assert.deepEqual(canonicalAxis('Body Length'), { axis: 'Length', basis: 'garment' }, 'how long the shirt is');
  for (const h of ['Brand Size', 'UK Size', 'Weight', 'EU']) assert.equal(canonicalAxis(h), null, `${h} is not a length`);
});

test('Myntra: an unset end is not a range, and a missing unit follows the chart', () => {
  const g = extractSizeGuide({ sizes: [
    { label: 'M', available: true, measurements: [{ name: 'Chest', value: '38', minValue: '0', maxValue: '0', unit: 'Inches', type: 'GARMENT' }, { name: 'Waist', minValue: '30', maxValue: '32', unit: '' }] },
  ] });
  assert.deepEqual(g.table[0].measurements.Chest, { inch: 38 }, 'was the range 0 to 38, which agrees with anything smaller');
  assert.deepEqual(g.table[0].measurements.Waist, { inch: 31, inchRange: [30, 32] }, 'was read as 30 cm');
});

test('Tata CLiQ: a chart that could not be read is not "publishes no chart"', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('{}', { status: 403 });
  assert.deepEqual(await fetchCliqSizeGuide('MP1'), { error: 'blocked' });
  globalThis.fetch = async () => new Response(JSON.stringify({ sizeGuideList: [{ dimensionSize: 'M', dimensionList: [{ dimension: '1. CHEST', dimensionValue: '36 - 38', dimensionUnit: 'IN' }] }] }), { status: 200 });
  const g = await fetchCliqSizeGuide('MP1');
  globalThis.fetch = real;
  assert.deepEqual(g.units, ['inch']);
  assert.deepEqual(g.table[0].measurements[g.dimensions[0]], { inch: 37, inchRange: [36, 38] }, 'was read as centimetres');
});

test('one garment, two size languages: lined up by the brand size, for the whole chart', () => {
  const sc = compareSizeCharts({ tatacliq: { guide: guide([['38', { Chest: 40 }], ['40', { Chest: 42 }]]) },
    myntra: { guide: guide([['S', { Chest: 40 }, { brandSize: '38' }], ['M', { Chest: 43.5 }, { brandSize: '40' }]]) } });
  assert.deepEqual(sc.rows.map((r) => r.size), ['38', '40']);
  assert.equal(cell(sc, '38', 'Chest|garment').status, 'match');
  assert.equal(cell(sc, '40', 'Chest|garment').severity, 'major');
  assert.equal(sc.rows[1].labels.myntra, 'M', "Myntra's own label is still shown");
  assert.match(sc.summary.notes[0], /brand's own size/);
  assert.match(sc.summary.headline, /1 of 2 measurements differs\. The largest gap is 1\.5", chest in 40\./);
});

test('body and garment measurements are never compared, and the reader is told', () => {
  const sc = compareSizeCharts({ tatacliq: { guide: guide([['M', { Chest: 42 }]], 'garment') }, myntra: { guide: guide([['M', { Chest: 38 }]], 'body') } });
  assert.equal(sc.summary.comparedCells, 0);
  assert.equal(sc.summary.verdict, 'not_comparable');
  assert.match(sc.summary.notes.join(' '), /Chest is not compared: Myntra gives the body, Tata CLIQ the garment\./);
});

test('impossible and contradictory values are left out and named', () => {
  const sc = compareSizeCharts({ tatacliq: { guide: guide([['M', { Chest: 380, Waist: { inch: 32, cm: 32 }, Hip: { inch: 40, cm: 46 } }]]) }, myntra: { guide: guide([['M', { Chest: 38, Waist: 32, Hip: 40 }]]) } });
  assert.equal(cell(sc, 'M', 'Chest|garment').status, 'single');
  assert.equal(sc.problems.length, 3, sc.problems.join(' | '));
  assert.match(sc.problems[0], /Tata CLIQ gives an impossible value \(380"\) for chest in M/);
});

test('a flat measure is explained, and does not stop the other two from being compared', () => {
  const two = compareSizeCharts({ tatacliq: { guide: guide([['M', { Waist: 16 }]]) }, myntra: { guide: guide([['M', { Waist: 32 }]]) } });
  assert.equal(cell(two, 'M', 'Waist|garment').reason, 'half_measure');
  const three = compareSizeCharts({ tatacliq: { guide: guide([['M', { Waist: 32 }]]) }, myntra: { guide: guide([['M', { Waist: 32.2 }]]) }, ajio: { guide: guide([['M', { Waist: 16 }]]) } });
  assert.equal(cell(three, 'M', 'Waist|garment').status, 'match');
  assert.deepEqual(cell(three, 'M', 'Waist|garment').setAside, { ajio: 'half_measure' });
});

test('a difference is stated in the numbers the shops printed', () => {
  const sc = compareSizeCharts({ tatacliq: { guide: guide([['M', { Chest: { inch: 37, inchRange: [36, 38] } }]]) }, myntra: { guide: guide([['M', { Chest: 41 }]]) } });
  assert.equal(sc.flags[0].text, 'Myntra lists M chest at 41" vs Tata CLIQ 36–38" — 3" apart.');
});

const HTML = '<div>Garment Measurements in Inches</div><table><tr><th>Size</th><th>Brand Size</th><th>Chest</th><th>Front&nbsp;Length</th></tr><tr><td>S</td><td>38</td><td>40</td><td>28.5</td></tr><tr><td>M</td><td>40</td><td>42</td><td>29</td></tr></table>';
test('a pasted chart: a table, tabs, or sizes across the top', () => {
  const a = readPastedChart({ html: HTML });
  assert.ok(a.savable, JSON.stringify(a));
  assert.deepEqual([a.unit, a.basis, a.columns], ['inch', 'garment', ['Chest', 'Front Length']]);
  assert.deepEqual(a.guide.table[1].measurements, { Chest: { inch: 42 }, 'Front Length': { inch: 29 } });
  assert.equal(a.guide.table[1].brandSize, '40');
  const b = readPastedChart({ text: 'Size\tChest (cm)\tWaist (cm)\nS\t96-100\t80\nM\t101\t85', basis: 'body' });
  assert.deepEqual(b.guide.table[0].measurements['Chest (cm)'], { cm: 98, cmRange: [96, 100] });
  assert.equal(b.guide.table[0].basis['Chest (cm)'], 'body');
  const c = readPastedChart({ text: 'Measurement\tS\tM\tL\nChest\t38\t40\t42\nShoulder\t17\t17.5\t18', unit: 'inch', basis: 'garment' });
  assert.deepEqual(c.guide.table.map((r) => [r.size, r.measurements.Chest.inch, r.measurements.Shoulder.inch]), [['S', 38, 17], ['M', 40, 17.5], ['L', 42, 18]]);
});

test('a pasted chart is never guessed at', () => {
  const bare = readPastedChart({ text: 'Size\tChest\nS\t38\nM\t40' });
  assert.deepEqual([bare.savable, bare.questions, bare.guide], [false, ['unit', 'basis'], null]);
  const wrong = readPastedChart({ text: 'Size\tChest\nS\t96\nM\t400', unit: 'inch', basis: 'garment' });
  assert.equal(wrong.savable, false);
  assert.match(wrong.errors[0], /Chest in S is 96 inches, which can't be right/);
  assert.match(readPastedChart({ text: 'Size\tChest\nS\tabout forty\nM\t40', unit: 'inch', basis: 'garment' }).errors[0], /not a measurement/);
  assert.match(readPastedChart({ text: 'Size\tChest\nM\t38\nM\t40', unit: 'inch', basis: 'garment' }).errors[0], /twice/);
  assert.match(readPastedChart({ text: 'Size\tChest\nS\t38\nM\t48\nL\t42\nXL\t44', unit: 'inch', basis: 'garment' }).warnings[0], /gets smaller at L/);
  assert.match(readPastedChart({ text: 'hello there' }).errors[0], /No size chart found/);
  assert.match(readPastedChart({}).errors[0], /Paste the size chart/);
});

const twin = (code, title, over = {}) => ({ anchor: { id: `MP${code}`, brand: 'Acme', title: 'Acme Shirt', gender: 'men', garment: 'shirt', sizeGuide: guide([['S', { Chest: 40 }], ['M', { Chest: 42 }]]) },
  competitors: { ajio: { status: 'matched', verification: { level: 'verified' }, product: { id: `${code}001`, brand: 'Acme', title, gender: 'men', url: `https://www.ajio.com/acme/p/${code}_blue`, ...over } } } });

test('one paste serves its brand, gender, category and fit, and says so', async () => {
  const slim1 = twin('460000001', 'Men Slim Fit Shirt'), slim2 = twin('460000002', 'Men Slim Fit Shirt'), relaxed = twin('460000003', 'Men Relaxed Fit Shirt');
  const watch = structuredClone(slim1); watch.anchor.garment = 'watch';
  assert.equal(missingCharts([watch]).total, 0, 'a watch has no size chart to ask for');
  const before = missingCharts([slim1, slim2, relaxed]);
  assert.deepEqual([before.total, before.products, before.items[0].products, before.items[0].fit], [2, 3, 2, 'slim']);
  assert.equal(sizeChartOf(slim1).unavailable.ajio, 'needs_chart');

  const where = listingOf('https://www.ajio.com/acme/p/460000001_blue?x=1');
  const saved = await saveChart(where, chartKeyOf(slim1.competitors.ajio.product, slim1.anchor), readPastedChart({ html: HTML }), 'Asha');
  assert.equal(saved.conflict, false);
  assert.deepEqual(sizeChartOf(slim1).sources.ajio.shared, false);
  const shared = sizeChartOf(slim2);
  assert.equal(shared.sources.ajio.shared, true);
  assert.equal(shared.sources.ajio.addedBy, 'Asha');
  assert.equal(cell(shared, 'M', 'Chest|garment').status, 'match');
  assert.equal(sizeChartOf(relaxed).unavailable.ajio, 'needs_chart', "another fit's chart is not used");
  assert.equal(missingCharts([slim1, slim2, relaxed]).products, 1);

  // A second chart under the same key that disagrees: neither is shared any more.
  const slim3 = twin('460000004', 'Men Slim Fit Shirt');
  const other = await saveChart(listingOf('https://www.ajio.com/acme/p/460000002_blue'), chartKeyOf(slim2.competitors.ajio.product, slim2.anchor), readPastedChart({ html: HTML.replace('>42<', '>44<') }), 'Ravi');
  assert.equal(other.conflict, true);
  assert.equal(cell(sizeChartOf(slim1), 'M', 'Chest|garment').status, 'match', 'each still serves its own listing');
  assert.equal(cell(sizeChartOf(slim2), 'M', 'Chest|garment').status, 'mismatch');
  assert.equal(sizeChartOf(slim3).unavailable.ajio, 'charts_conflict');
  const m = missingCharts([slim1, slim2, slim3]);
  assert.deepEqual([m.conflicts.length, m.conflicts[0].charts.length, m.items[0].key], [1, 2, 'listing|460000004_blue']);
  await removeChart(other.id);
  assert.equal(pastedChartFor('ajio', slim3.competitors.ajio.product, slim3.anchor).source.shared, true);
  assert.equal(listCharts('ajio').length, 1);
});

test('only an Ajio product page is a source, and an unproven pair takes no chart', () => {
  for (const u of ['https://evil.example/www.ajio.com/p/460000001_blue', 'https://www.ajio.com.evil.example/p/460000001_blue', 'http://127.0.0.1/p/1_a#ajio.com', 'https://www.ajio.com/shop/men', 'x']) assert.equal(listingOf(u), null, u);
  const pair = twin('460000009', 'Men Slim Fit Shirt', { sizeGuide: guide([['M', { Chest: 60 }]]) });
  pair.competitors.ajio.verification.level = 'review';
  const sc = sizeChartOf(pair);
  assert.equal(sc.unavailable.ajio, 'pending_review');
  assert.equal(sc.summary.verdict, 'single_source');
});

test('the Excel shows each chart as one block, with its headline, source and gaps', async () => {
  const { toExportRow } = await import('../src/export/rows.mjs');
  const { buildWorkbook } = await import('../src/export/workbook.mjs');
  const { default: ExcelJS } = await import('exceljs');
  const cmp = { ...twin('460000001', 'Men Slim Fit Shirt'), matchedAt: new Date().toISOString() };
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook([toExportRow(cmp)]));
  const rows = wb.getWorksheet('Size Charts').getSheetValues().slice(1).map((r) => r.slice(1));
  const at = (h) => rows[0].indexOf(h);
  assert.deepEqual([rows[1][at('Tata CLIQ (in)')], rows[1][at('Ajio (in)')], rows[1][at('Status')]], [40, 40, 'Same']);
  assert.match(rows[1][at('Note')], /All 2 shared measurements agree\. Ajio chart copied from the product page/);
  assert.match(rows[1][at('Note')], /Myntra|shared/);
});
