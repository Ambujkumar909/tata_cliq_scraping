import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildWorkbook } from '../src/export/workbook.mjs';
import { unavailableRow, sizeAvailability } from '../src/export/rows.mjs';

const row = (id, sourceRow, duplicateOf) => ({
  id, sourceRow, duplicateOf, brand: 'Allen Solly', title: 'Men Trousers', cliqPrice: 1999, matchedCount: 1, posture: 'undercut', position: 'Undercut',
  cliqSizes: { inStock: ['S', 'M'], outOfStock: ['L'] },
  competitors: { myntra: { price: 1799, url: 'https://www.myntra.com/1', sizes: null }, ajio: { price: null, statusLabel: 'No match found', sizes: null } },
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
  assert.equal(f.getCell('E4').value, 'Not available on Tata CLiQ');
  assert.equal(wb.getWorksheet('Luxury').rowCount, 2);
  const summary = wb.getWorksheet('Summary').getSheetValues().flat().join('|');
  assert.match(summary, /Products in this export\|2\|/);
  assert.match(summary, /Not available on Tata CLiQ\|1/);
  assert.match(summary, /Duplicate rows in the upload\|1/);
});

test('the catalogue export is unchanged: Summary + Comparison', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook([row('MP000000000000001')]));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Comparison']);
  const c = wb.getWorksheet('Comparison');
  assert.equal(c.getCell('A1').value, 'Brand');
  assert.deepEqual(['E1', 'F1', 'G1'].map((a) => c.getCell(a).value), ['Tata CLiQ Sizes', 'Myntra Sizes', 'Ajio Sizes']);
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
  assert.equal(r.competitors.ajio.statusLabel, 'Waiting for review');
  assert.equal(r.matchedCount, 1);
  assert.equal(r.position, 'Undercut', 'position reads the proven price only');
  const cut = toExportRow(cmp({ status: 'no_match', timing: { sweepIncomplete: true } }, { status: 'no_match' }));
  assert.equal(cut.competitors.myntra.statusLabel, 'Not fully checked');
  assert.equal(cut.competitors.ajio.statusLabel, 'No match found');
  assert.equal(cut.matchedCount, 0);
});

test('Size Charts: CLIQ beside proven twins only, judged by the software, legacy ranges healed', async () => {
  const { toExportRow } = await import('../src/export/rows.mjs');
  const guide = (rows) => ({ table: rows.map(([size, m]) => ({ size, measurements: m })) });
  const cliq = guide([['S', { Chest: { inch: 40, inchRange: [39, 41] } }], ['M', { Chest: { inch: -1, inchRange: [-34, 32] } }], ['L', { Waist: { inch: 14.96 } }]]);
  const myntra = guide([['S', { Chest: { inch: 40 } }], ['M', { Chest: { inch: 33 } }], ['L', { Waist: { inch: 38 } }]]);
  const ajio = guide([['S', { Chest: { inch: 44 } }]]);
  const saved = (id) => ({ anchor: { id, brand: 'Jockey', title: 'Men Polo', price: 999, mrp: 1149, sizeGuide: cliq }, competitors: {
    myntra: { status: 'matched', verification: { level: 'verified' }, product: { id: '1', price: 899, mrp: 1149, url: 'https://x/1', sizeGuide: myntra } },
    ajio: { status: 'matched', verification: { level: 'review' }, product: { id: '2', price: 850, mrp: 1149, url: 'https://x/2', sizeGuide: ajio } } } });
  const rows = [{ ...toExportRow(saved('MP1')), sourceRow: 2 }, { ...toExportRow(saved('MP2')), sourceRow: 3 }];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildWorkbook([], { sheets: [{ name: 'Fashion', rows }] }));
  const s = wb.getWorksheet('Size Charts');
  const got = []; s.eachRow((r, n) => { if (n > 1) got.push(r.values.slice(1).map((v) => v ?? null)); });
  const by = (size) => got.find((v) => v[3] === size);
  assert.equal(got.length, 3, 'two size listings of one style share one block; one row per size and measurement');
  assert.equal(by('S')[0], 'MP1, MP2');
  assert.deepEqual([by('S')[6], by('S')[7], by('S')[8] ?? null, by('S')[10]], ['39–41', 40, null, 'Same'], 'interval overlap is the same; the look-alike awaiting review adds nothing');
  assert.deepEqual([by('M')[6], by('M')[10]], ['32–34', 'Same'], 'a range once read as [-34, 32] is 32-34 again');
  assert.equal(by('L')[10], 'Not comparable', '14.96 vs 38 is a unit slip, not a size difference');
});

test('a range is never read as a negative number', async () => {
  const { parseMeasurement } = await import('../src/lib/format.mjs');
  assert.deepEqual(parseMeasurement('32-34'), { value: 33, lo: 32, hi: 34 });
  assert.deepEqual(parseMeasurement('56- 58.5'), { value: 57.25, lo: 56, hi: 58.5 });
  assert.deepEqual(parseMeasurement('36'), { value: 36, lo: 36, hi: 36 });
});

test('a product repeated on another sheet keeps that sheet, and its label names the first one', async () => {
  const { parseSheet } = await import('../src/import/parse.mjs');
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Data').addRows([['listing_id'], ['MP000000000000001']]);
  wb.addWorksheet('Returns').addRows([['listing_id'], ['MP000000000000009'], ['MP000000000000001']]);
  const parsed = await parseSheet(Buffer.from(await wb.xlsx.writeBuffer()), 'two.xlsx');
  const item = parsed.items.find((i) => i.id === 'MP000000000000001');
  assert.deepEqual(item.sourceRows, [{ sheet: 'Data', row: 2 }, { sheet: 'Returns', row: 3 }]);

  const out = new ExcelJS.Workbook();
  await out.xlsx.load(await buildWorkbook([], { sheets: [{ name: 'Returns', rows: [{ ...row('MP000000000000001', 3), duplicateOf: 2, duplicateOfSheet: 'Data' }] }] }));
  assert.equal(out.getWorksheet('Returns').getCell('C2').value, 'Duplicate of Data row 2');
});

test('long codes that Excel rounded are pointed out in plain words, and the import still works', async () => {
  const { parseSheet } = await import('../src/import/parse.mjs');
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Sheet1');
  ws.addRow(['listing_id', 'sku_code', 'price']);
  for (let i = 0; i < 8; i++) ws.addRow([`MP00000000000000${i}`, 8905940000000 + (i > 4 ? 1234567 : 0), 100000]);
  const r = await parseSheet(Buffer.from(await wb.xlsx.writeBuffer()), 'x.xlsx');
  assert.deepEqual([r.total, r.warnings.length, r.warnings[0].column, r.warnings[0].cells], [8, 1, 'sku_code', 5]);
  assert.match(r.warnings[0].message, /format the column as Text/);
  const csv = await parseSheet(Buffer.from(['listing_id,sku_code', ...Array.from({ length: 6 }, (_, i) => `MP00000000000000${i},8.90594E+12`)].join('\n')), 'x.csv');
  assert.deepEqual([csv.total, csv.warnings[0]?.cells], [6, 6]);
});
