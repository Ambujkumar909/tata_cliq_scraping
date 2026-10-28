import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { buildCatalogue } from '../src/export/catalogue.mjs';
import { toExportRow } from '../src/export/rows.mjs';

const HEAD = ['Field Name', 'SKU Code', 'SKU Name', 'SKU Classification', 'Style', 'Brand', 'Bust (Inches)', 'Waist (Inches)',
  'Category Hierarchy [Tops-Inorbit]', 'HSN Code', 'Color', 'SKUImg1', 'SKUImg2'];

async function template() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Product');
  ws.addRow(HEAD);
  ws.addRow(HEAD.map(() => 'Text Field'));
  ws.addRow(HEAD.map((h) => (/HSN|Code|Name|Classification|Bust/.test(h) ? 'Mandatory' : 'Optional')));
  ws.addRow(['TEMPLATE-ID']);
  ws.addRow(HEAD.map(() => 'instruction'));
  ws.addRow([null, '890001', 'Sample', 'Variant', 'S1', 'Soch', 32, 26, 'Women>Western', '6206', 'Pink', 'img']);
  ws.addRow([null, 'S1', 'Sample', 'Style', null, 'Soch']);
  const m = wb.addWorksheet('Masters');
  m.getCell('K1').value = 'Navy Blue';
  const file = path.join(os.tmpdir(), `pl-template-${process.pid}.xlsx`);
  await wb.xlsx.writeFile(file);
  return file;
}

test('a catalogue template is filled: sample rows replaced, gaps "Not available", competitor columns added', async () => {
  const anchor = { id: 'MP1', brand: 'Rigo', title: 'Rigo Jeans', garment: 'jeans', gender: 'men', color: 'navy blue', mrp: 2999, price: 1999,
    images: ['https://img/1'], inventory: [{ size: '30', available: true, count: 4 }, { size: '32', available: false }],
    sizeGuide: { table: [{ size: '30', measurements: { Waist: { inch: 30 } } }, { size: '32', measurements: { Waist: { inch: 32 } } }] } };
  const product = (price) => ({ id: 'x', title: 'Rigo Jeans', price, mrp: 2999, url: 'https://m/x' });
  const row = toExportRow({ anchor, competitors: {
    myntra: { status: 'matched', product: product(1899), verification: { level: 'verified' } },
    ajio: { status: 'matched', product: product(1500), verification: { level: 'review' } } } });

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildCatalogue([{ ...row, id: 'MP1' }], { template: await template(), anchorOf: () => anchor }));
  const ws = wb.getWorksheet('Product');
  const col = (name) => ws.getRow(1).values.indexOf(name);
  const at = (r, name) => { const v = ws.getRow(r).getCell(col(name)).value; return v?.text ?? v; };

  assert.equal(ws.getCell('A4').value, 'TEMPLATE-ID', 'header rows kept');
  assert.equal(ws.rowCount, 8, 'two sizes, then the style row; the sample rows are gone');
  assert.deepEqual([6, 7, 8].map((r) => at(r, 'SKU Classification')), ['Variant', 'Variant', 'Style']);
  assert.equal(at(6, 'SKU Code'), 'Not available', 'no public barcode');
  assert.equal(at(8, 'SKU Code'), 'MP1');
  assert.equal(at(6, 'Style'), 'MP1');
  assert.equal(at(7, 'Waist (Inches)'), 32);
  assert.equal(at(6, 'Bust (Inches)'), 'Not available', 'jeans have no bust');
  assert.equal(at(6, 'Category Hierarchy [Tops-Inorbit]'), 'Not available', 'no bottoms path in a tops template');
  assert.equal(at(6, 'HSN Code'), 'Not available');
  assert.equal(at(6, 'Color'), 'Navy Blue', "the template's own spelling");
  assert.equal(at(6, 'SKUImg2'), null, 'a column the sample leaves blank stays blank without data');
  assert.equal(at(6, 'Myntra Price'), 1899);
  assert.equal(at(6, 'Ajio Price'), 'Not available', 'a look-alike awaiting review is not a price');
  assert.equal(at(8, 'Price Position'), 'Undercut');
  assert.ok(wb.getWorksheet('Masters'), 'dropdown lists kept');
});
