/** A spreadsheet or CSV file as sheets of rows of cells, for the readers that need columns. */
import ExcelJS from 'exceljs';

/** One Excel cell as text, a number, a date or null. A link gives its address, not its shortened label. */
function cellValue(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return v;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v !== 'object') return v;
  if (v.hyperlink) return String(v.hyperlink).trim();
  if (Array.isArray(v.richText)) return v.richText.map((r) => r.text || '').join('').trim() || null;
  if ('result' in v || 'formula' in v || 'sharedFormula' in v) return cellValue(v.result?.error ? null : v.result);
  return v.text != null ? cellValue(v.text) : null;
}

/** CSV by RFC 4180: quoted cells may hold commas, quotes and line breaks. */
export function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim() || null));
}

/** [{ name, rows: [{ row, cells }] }], rows numbered as the file shows them. */
export async function readGrid(buffer, filename) {
  if (/\.csv$/i.test(filename)) {
    return [{ name: 'csv', rows: csvRows(buffer.toString('utf8')).map((cells, i) => ({ row: i + 1, cells })).filter((r) => r.cells.some((c) => c != null)) }];
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb.worksheets.map((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (r, row) => {
      const cells = [];
      r.eachCell({ includeEmpty: false }, (c, n) => { cells[n - 1] = cellValue(c.value); });
      for (let i = 0; i < cells.length; i++) cells[i] ??= null;
      if (cells.some((c) => c != null)) rows.push({ row, cells });
    });
    return { name: ws.name, rows };
  });
}
