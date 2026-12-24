/**
 * The forms people fill in: one page for a brand (fabric, fit, wash care and
 * size chart) and one for a data supplier (price, stock, rating). The columns
 * are the ones supplied-read.mjs recognises, and a test reads each form back.
 */
import ExcelJS from 'exceljs';
import { MEASURES } from './supplied-read.mjs';

const INK = 'FF1F2937', ACCENT = 'FFE11D48', PALE = 'FFF3F4F6', LINE = 'FFD1D5DB', MUTED = 'FF6B7280';
const ROWS = 200;

const FORMS = {
  brand: {
    title: 'Product details form',
    steps: [
      'Use one row for each size. Fill the product details on its first row and leave them empty on the rows below it.',
      'Enter each measurement as a number, without the unit. Say in "Unit" and "Measured on" how it was measured.',
      'Leave anything you do not know empty. Columns marked * are needed.',
    ],
    columns: [
      ['Ajio product link *', 44], ['Tata CLiQ listing ID', 20], ['Brand *', 16], ['Gender', 10], ['Category', 14], ['Fit', 12],
      ['Fabric', 24], ['Wash care', 24], ['Size', 8], ['Unit', 8], ['Measured on', 13], ...MEASURES.map((m) => [m, 10]),
    ],
    lists: { Gender: ['Men', 'Women', 'Boys', 'Girls', 'Unisex', 'Kids'], Unit: ['inch', 'cm'], 'Measured on': ['Garment', 'Body'] },
    example: [
      ['https://www.ajio.com/…/p/123456789_blue', 'MP000000012345678', 'Example Brand', 'Men', 'Shirt', 'Slim', '98% Cotton, 2% Elastane', 'Machine wash cold', 'M', 'inch', 'Garment', 41, null, null, 17.5, 29, 25],
      [null, null, null, null, null, null, null, null, 'L', 'inch', 'Garment', 43, null, null, 18, 29.5, 25.5],
    ],
  },
  supplier: {
    title: 'Price and stock file',
    steps: [
      'Use one row for each product.',
      'Fill "Read at" with the date and time the values were read from Ajio, as year-month-day hour:minute, Indian time.',
      'Leave anything that was not read empty. Columns marked * are needed.',
    ],
    columns: [
      ['Ajio product link *', 50], ['Tata CLiQ listing ID', 20], ['Brand', 16], ['Selling price', 13], ['MRP', 11], ['Discount', 11],
      ['Stock', 13], ['Sizes in stock', 20], ['Rating', 9], ['Number of ratings', 18], ['Read at *', 18],
    ],
    lists: { Stock: ['In stock', 'Out of stock'] },
    example: [['https://www.ajio.com/…/p/123456789_blue', 'MP000000012345678', 'Example Brand', 1199, 1999, '40%', 'In stock', 'S, M, L', 4.2, 118, '2026-01-15 10:30']],
  },
};

const letter = (n) => (n > 26 ? String.fromCharCode(64 + Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

export async function buildSuppliedTemplate(kind) {
  const form = FORMS[kind];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PriceLens';
  const heads = form.columns.map(([h]) => h);
  const width = heads.length;
  const table = (ws, at) => {
    const row = ws.getRow(at);
    heads.forEach((h, i) => {
      const c = row.getCell(i + 1);
      c.value = h;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INK } };
      c.alignment = { vertical: 'middle', wrapText: true };
    });
    row.height = 30;
  };
  const setup = (ws) => {
    ws.columns = form.columns.map(([, w]) => ({ width: w }));
    ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  };

  const ws = wb.addWorksheet('Form', { views: [{ state: 'frozen', ySplit: 6 }] });
  setup(ws);
  ws.getCell('A1').value = form.title;
  ws.getCell('A1').font = { bold: true, size: 15, color: { argb: ACCENT } };
  form.steps.forEach((s, i) => {
    ws.getCell(`A${i + 2}`).value = `${i + 1}. ${s}`;
    ws.getCell(`A${i + 2}`).font = { size: 10, color: { argb: INK } };
  });
  ws.pageSetup.printTitlesRow = '6:6';
  table(ws, 6);
  for (let r = 7; r < 7 + ROWS; r++) {
    for (let c = 1; c <= width; c++) {
      const cell = ws.getRow(r).getCell(c);
      cell.border = { bottom: { style: 'hair', color: { argb: LINE } }, right: { style: 'hair', color: { argb: LINE } } };
      if (/link|ID|Sizes|Read at/.test(heads[c - 1])) cell.numFmt = '@';
    }
  }
  for (const [head, values] of Object.entries(form.lists)) {
    const col = letter(heads.indexOf(head) + 1);
    ws.dataValidations.add(`${col}7:${col}${6 + ROWS}`, { type: 'list', allowBlank: true, formulae: [`"${values.join(',')}"`], showErrorMessage: true, errorTitle: head, error: `Choose ${values.join(' or ')}.` });
  }
  const numbers = kind === 'brand' ? MEASURES : ['Selling price', 'MRP'];
  for (const head of numbers) {
    const col = letter(heads.indexOf(head) + 1);
    ws.dataValidations.add(`${col}7:${col}${6 + ROWS}`, { type: 'decimal', operator: 'greaterThan', allowBlank: true, formulae: [0], showErrorMessage: true, errorTitle: head, error: 'Enter a number, without a unit or currency sign.' });
  }

  // The example sits on its own sheet, so it can never be sent back as data.
  const ex = wb.addWorksheet('Example');
  setup(ex);
  table(ex, 1);
  for (const values of form.example) {
    const row = ex.addRow(values);
    row.eachCell({ includeEmpty: true }, (c) => { c.font = { italic: true, size: 10, color: { argb: MUTED } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PALE } }; });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
