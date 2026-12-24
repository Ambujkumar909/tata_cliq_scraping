/**
 * The import template.
 *
 * Generated rather than shipped as a static file so it can never drift from
 * what the parser actually accepts — the columns, the examples and the stated
 * limits all come from the same code and config the importer uses.
 *
 * Worth being explicit: this template is a convenience, NOT a requirement. The
 * parser scans every cell of every sheet, so a client's own sheet works as-is.
 * The template exists to answer "what should I send you?", not to constrain it.
 */
import ExcelJS from 'exceljs';
import { config } from '../config.mjs';

const HEADER_FILL = 'FF1F2937';
const ACCENT = 'FFE11D48';

/** One example row per supported way of naming a product. */
const EXAMPLES = [
  {
    n: 1,
    cliq: 'https://www.tatacliq.com/us-polo-assn-denim-co-brown-cotton-relaxed-fit-printed-polo-tshirt/p-mp000000030566080',
    myntra: 'https://www.myntra.com/tshirts/u.s.+polo+assn.+denim+co./us-polo-assn-denim-co-brand-logo-printed-polo-collar-pure-cotton-slim-fit-t-shirt/32409751/buy',
    ajio: '',
    note: 'A Tata CLiQ link with a Myntra link. PriceLens says whether its own match is the same listing.',
  },
  {
    n: 2,
    cliq: 'https://www.tatacliq.com/us-polo-assn-dark-blue-cotton-skinny-fit-jeans/p-mp000000015591452',
    myntra: '',
    ajio: '',
    note: 'A Tata CLiQ link. PriceLens searches Myntra and Ajio.',
  },
  {
    n: 3,
    cliq: 'MP000000021772481',
    myntra: '',
    ajio: '',
    note: 'A listing ID on its own works too.',
  },
];

export async function buildTemplate() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PriceLens';
  wb.created = new Date();

  // ── Sheet 1: the sheet the user fills in ──────────────────────
  const ws = wb.addWorksheet('Products', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: '#', key: 'n', width: 6 },
    { header: 'Tata CLiQ URL or Listing ID', key: 'cliq', width: 62 },
    { header: 'Myntra URL (optional)', key: 'myntra', width: 42 },
    { header: 'Ajio URL (optional)', key: 'ajio', width: 42 },
    { header: 'Notes (ignored by the importer)', key: 'note', width: 58 },
  ];

  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  head.height = 22;
  head.alignment = { vertical: 'middle' };

  for (const ex of EXAMPLES) {
    const row = ws.addRow(ex);
    row.font = { italic: true, color: { argb: 'FF6B7280' } };
    row.getCell('note').alignment = { wrapText: false };
  }

  // A visible boundary between the worked examples and the user's own rows —
  // without it, someone appends to row 5 and ships us our own sample data.
  const marker = ws.addRow({ n: '', cliq: '▼  Delete the three example rows above and paste your own links below  ▼' });
  marker.font = { bold: true, color: { argb: ACCENT } };
  marker.getCell('cliq').alignment = { horizontal: 'left' };

  ws.autoFilter = { from: 'A1', to: 'E1' };

  // ── Sheet 2: how it is read ───────────────────────────────────
  const info = wb.addWorksheet('How this works');
  info.columns = [{ width: 3 }, { width: 108 }];
  const lines = [
    ['h', 'What you can upload'],
    ['p', 'You do not have to use this template. Every cell of every sheet is read, so your own'],
    ['p', 'spreadsheet works as it is. The order and names of the columns do not matter.'],
    ['', ''],
    ['h', 'A product can be named three ways'],
    ['b', 'A full product URL:  https://www.tatacliq.com/<slug>/p-mp000000030566080'],
    ['b', 'A cell with a link in it. The address behind the text is read.'],
    ['b', 'A listing ID:  MP000000030566080'],
    ['', ''],
    ['h', 'Competitor URLs are optional'],
    ['p', 'If a row also has a Myntra or Ajio link, PriceLens checks that listing first and still has to'],
    ['p', 'prove it is the same product. The result says whether its match is the listing you gave.'],
    ['', ''],
    ['h', 'What happens to your rows'],
    ['b', 'The same product listed twice is compared once; the original row numbers are kept.'],
    ['b', 'Rows with no Tata CLiQ link are left out, so headings and notes are fine.'],
    ['b', 'A product that cannot be read keeps its row, with the reason. The rest of the file continues.'],
    ['', ''],
    ['h', 'Limits and timing'],
    ['b', `Up to ${config.importMaxRows.toLocaleString('en-IN')} products per file, max ${config.importMaxUploadMb} MB.`],
    ['b', 'Formats: .xlsx, .xlsm, .csv'],
    ['b', 'Each product takes several seconds or more, depending on how fast the shops answer.'],
    ['b', 'Products compared recently use their saved result, so uploading a file again is much faster.'],
    ['b', 'The run continues in the background. You can close the browser and come back to it.'],
  ];
  for (const [kind, text] of lines) {
    const row = info.addRow(['', kind === 'b' ? `•   ${text}` : text]);
    const cell = row.getCell(2);
    if (kind === 'h') cell.font = { bold: true, size: 12, color: { argb: HEADER_FILL } };
    else if (kind === 'b') cell.font = { size: 11, color: { argb: 'FF374151' } };
    else cell.font = { size: 11, color: { argb: 'FF374151' } };
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
