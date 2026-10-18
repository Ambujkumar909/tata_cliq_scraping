import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildWorkbook } from '../src/export/workbook.mjs';
import { unavailableRow, sizeAvailability } from '../src/export/rows.mjs';

const row = (id, sourceRow, duplicateOf) => ({
  id, sourceRow, duplicateOf, brand: 'Allen Solly', title: 'Men Trousers', cliqPrice: 1999, matchedCount: 1, posture: 'undercut', position: 'Undercut',
  cliqSizes: { inStock: ['S', 'M'], outOfStock: ['L'] },
  competitors: { myntra: { price: 1799, url: 'https://www.myntra.com/1', sizes: null }, ajio: { price: null, statusLabel: 'No match', sizes: null } },
});

test('an import exports one sheet per uploaded sheet and one row per uploaded row', async () => {
  const gone = { ...unavailableRow({ id: 'MP000000000000002' }), sourceRow: 4 };
  const buffer = await buildWorkbook([], { sheets: [
    { name: 'Fashion', rows: [row('MP000000000000001', 2), row('MP000000000000001', 3, 2), gone] },
    { name: 'Luxury', rows: [row('MP000000000000003', 2)] },
  ] });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Fashion', 'Luxury']);
  const f = wb.getWorksheet('Fashion');
  assert.equal(f.rowCount, 4);
  assert.deepEqual([f.getCell('A1').value, f.getCell('B1').value, f.getCell('C1').value], ['Listing ID', 'Input row', 'Duplicate']);
  assert.deepEqual([f.getCell('A2').value, f.getCell('B2').value, f.getCell('C2').value], ['MP000000000000001', 2, null]);
  assert.deepEqual([f.getCell('A3').value, f.getCell('B3').value, f.getCell('C3').value], ['MP000000000000001', 3, 'Duplicate of row 2']);
  assert.equal(f.getCell('E4').value, 'Not available on Tata CLIQ');
  assert.equal(wb.getWorksheet('Luxury').rowCount, 2);
  const summary = wb.getWorksheet('Summary').getSheetValues().flat().join('|');
  assert.match(summary, /Products in this export\|2\|/);
  assert.match(summary, /Not available on Tata CLIQ\|1/);
  assert.match(summary, /Duplicate rows in the upload\|1/);
});

test('the catalogue export is unchanged: Summary + Comparison', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook([row('MP000000000000001')]));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Comparison']);
  const c = wb.getWorksheet('Comparison');
  assert.equal(c.getCell('A1').value, 'Brand');
  assert.deepEqual(['E1', 'F1', 'G1'].map((a) => c.getCell(a).value), ['CLIQ Sizes', 'Myntra Sizes', 'Ajio Sizes']);
  assert.equal(c.getCell('E2').value, 'S, M (out of stock: L)');
  assert.equal(c.getCell('F2').value, 'Not available', 'matched, but its size list was not read');
  assert.equal(c.getCell('G2').value, null, 'no match, no sizes');
});

test('sizes split into in stock and out of stock, in wearing order', () => {
  assert.deepEqual(sizeAvailability([{ size: 'L', available: false }, { size: 's', available: true }, { size: 'M', available: null }, { size: '2XL', available: true }]),
    { inStock: ['S', 'M', 'XXL'], outOfStock: ['L'] });
  assert.deepEqual(sizeAvailability(['32', '30']), { inStock: ['30', '32'], outOfStock: [] }, 'bare labels carry no stock flag');
  assert.equal(sizeAvailability([]), null);
});

test('only a proven twin is a price; a look-alike awaiting review and a cut-short sweep say so', async () => {
  const { toExportRow } = await import('../src/export/rows.mjs');
  const product = (id, price) => ({ id, title: 'Men Jeans', price, mrp: 2999, url: `https://x/${id}` });
  const cmp = (myntra, ajio) => ({ anchor: { id: 'MP1', brand: 'U.S. Polo Assn.', title: 'Men Jeans', price: 2039, mrp: 2999 }, competitors: { myntra, ajio } });
  const r = toExportRow(cmp(
    { status: 'matched', product: product('1', 1999), verification: { level: 'verified' } },
    { status: 'matched', product: product('2', 1500), verification: { level: 'review' } },
  ));
  assert.equal(r.competitors.myntra.price, 1999);
  assert.equal(r.competitors.ajio.price, null, 'a review-band pair is no price');
  assert.equal(r.competitors.ajio.statusLabel, 'Pending review');
  assert.equal(r.matchedCount, 1);
  assert.equal(r.position, 'Undercut', 'position reads the proven price only');
  const cut = toExportRow(cmp({ status: 'no_match', timing: { sweepIncomplete: true } }, { status: 'no_match' }));
  assert.equal(cut.competitors.myntra.statusLabel, 'Not fully checked');
  assert.equal(cut.competitors.ajio.statusLabel, 'No match');
  assert.equal(cut.matchedCount, 0);
});

test('Size Charts: proven platforms only, one block per style, difference over what is shown', async () => {
  const chart = { platforms: ['tatacliq', 'myntra', 'ajio'], tolerance: { matchIn: 0.4, majorIn: 1 },
    axes: [{ key: 'Chest|garment', axis: 'Chest', basis: 'garment' }],
    rows: [{ size: 'M', cells: { 'Chest|garment': { values: { tatacliq: { inch: 40 }, myntra: { inch: 40.2 }, ajio: { inch: 44 } } } } }] };
  const sized = (id, sourceRow) => ({ ...row(id, sourceRow), sizeChart: chart,
    competitors: { myntra: { status: 'matched', price: 1799, sizes: null }, ajio: { status: 'pending_review', price: null, sizes: null } } });
  const buffer = await buildWorkbook([], { sheets: [{ name: 'Fashion', rows: [sized('MP1', 2), sized('MP2', 3)] }] });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const s = wb.getWorksheet('Size Charts');
  assert.ok(s, 'sheet written');
  assert.equal(s.rowCount, 2, 'two size listings of one style: one block');
  const v = s.getRow(2).values.slice(1);
  assert.deepEqual(v.slice(0, 6), ['MP1, MP2', 'Allen Solly', 'Men Trousers', 'M', 'Chest', 'Garment']);
  assert.deepEqual([v[6], v[7], v[8] ?? null], [40, 40.2, null], 'the look-alike awaiting review has no values here');
  assert.deepEqual(v.slice(9), [0.2, 'Same']);
});
