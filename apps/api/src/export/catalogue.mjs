/**
 * An import's results written into a seller catalogue template (the Tata CLiQ
 * "Product" upload sheet), for teams that want the answer in that format.
 *
 * The template decides the layout: its five header rows, its columns, its
 * dropdown values (the "Masters" sheet) and the row shape of its sample — one
 * Variant row per size, then one Style row per product. Every column the
 * template requires or its sample fills gets a value: what the CLIQ page
 * published, else "Not available". Nothing is guessed: a barcode, HSN code or
 * manufacturer address no public page shows is "Not available", and so is a
 * field that does not apply (a bust measurement on jeans).
 *
 * The template carries no competitor data, so PriceLens adds its own columns
 * at the right (Myntra / Ajio price, match, link, gap, position, date), with
 * the same proven-only rule as every other export.
 */
import ExcelJS from 'exceljs';
import { GENDER_LABELS, PLATFORMS, normalizeSize } from './rows.mjs';
import { writeSizeChartSheet } from './workbook.mjs';

const NA = 'Not available';
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const title = (s) => (s ? String(s).replace(/\b\w/g, (c) => c.toUpperCase()) : null);
const TOPS = new Set(['shirt', 'tshirt', 'polo', 'top', 'sweatshirt', 'jacket', 'kurta']);

const PRODUCT_TYPE = {
  shirt: 'Tops -> Shirts', tshirt: 'Tops -> T-Shirts', polo: 'Tops -> T-Shirts', top: 'Tops -> Tops',
  sweatshirt: 'Tops -> Sweatshirts', jacket: 'Tops -> Jackets', kurta: 'Tops -> Kurtas',
  jeans: 'Bottoms -> Jeans', trousers: 'Bottoms -> Trousers', shorts: 'Bottoms -> Shorts', skirt: 'Bottoms -> Skirts',
  dress: 'Dresses -> Dresses',
};
// Only paths the template's own list holds. Anything else (all bottoms, a
// women's shirt) has no valid path in a Tops template: "Not available".
function hierarchy(a) {
  const formal = (a.categoryPath || []).some((c) => /formal/i.test(c));
  const paths = {
    men: { tshirt: 'Men>Topwear>Tshirts>T-Shirts', polo: 'Men>Topwear>Tshirts>T-Shirts',
      shirt: formal ? 'Men>Topwear>FormalShirts>FormalShirts' : 'Men>Topwear>CasualShirts>CasualShirts',
      sweatshirt: 'Men>Topwear>Sweatshirts>Sweatshirts', jacket: 'Men>Topwear>Jackets>Jackets', kurta: 'Men>IndianFestive>Kurta&KurtaSets>Kurtas' },
    women: { top: 'Women>Western>Tops>Tops', tshirt: 'Women>Western>TShirts>T-Shirts', sweatshirt: 'Women>Western>Sweaters&Sweatshirts>Sweatshirts',
      jacket: 'Women>Western>Jackets&Coats>Jackets', kurta: 'Women>IndianFusion>Kurta&Suits>Kurtas' },
  };
  return paths[a.gender]?.[a.garment] ?? null;
}

/** A size-chart measurement in inches, by any of its published names. */
function inch(guideRow, ...names) {
  const want = new Set(names.map(norm));
  for (const [k, v] of Object.entries(guideRow?.measurements || {})) if (want.has(norm(k)) && v?.inch != null) return v.inch;
  return null;
}

// CLIQ's wash-care text carries the care-symbol image's URL as words.
const washCare = (s) => title(String(s || '').replace(/\s*https?\b.*$/i, '').trim()) || null;
// A dropdown value and its spelled-out forms ("slim" → "slim fit"), none for a missing value.
const alt = (v, ...suffixes) => (v ? [v, ...suffixes.map((x) => `${v} ${x}`)] : []);
const SIZE_ALIAS = { '3XL': 'XXXL', '4XL': 'XXXXL', '5XL': 'XXXXXL' };

/**
 * Header name → value. `master(v, ...alts)` returns the template's own spelling
 * of a dropdown value when it has one, else our text.
 */
const FIELDS = {
  'sku code': ({ a, size }) => (size ? null : a.id), // per-size barcode: not public
  'sku name': ({ a }) => a.title,
  'sku classification': ({ size }) => (size ? 'Variant' : 'Style'),
  style: ({ a, size }) => (size ? a.id : null),
  'is approved': () => 'Y',
  'is active': ({ a, size }) => ((size ? size.available : a.inStock) ? 'Active' : 'InActive'),
  brand: ({ a }) => a.brand,
  'msrp/mrp': ({ a }) => a.mrp,
  'sale price': ({ a }) => a.price,
  description: ({ a }) => a.description,
  'size[apparel]': ({ size, master }) => size && master(SIZE_ALIAS[normalizeSize(size.size)] ?? normalizeSize(size.size), size.size),
  brand_size: ({ size }) => size?.size,
  'fit [tops]': ({ at, master }) => master(...alt(at.fit, 'fit')),
  'across shoulder (inches)': ({ g }) => inch(g, 'Across Shoulder', 'Shoulder'),
  'bust (inches)': ({ g }) => inch(g, 'Bust'),
  'chest (inches)': ({ g }) => inch(g, 'Chest'),
  'front length (inches)': ({ g, top }) => (top ? inch(g, 'Front Length', 'Length') : null),
  'hip size (inches)': ({ g }) => inch(g, 'Hip', 'Hips'),
  'waist (inches)': ({ g }) => inch(g, 'Waist'),
  'to fit bust (inches)': ({ g }) => inch(g, 'To Fit Bust'),
  'to fit waist ( inches )': ({ g }) => inch(g, 'To Fit Waist'),
  'to fit hip ( inches )': ({ g }) => inch(g, 'To Fit Hip'),
  'bottom length': ({ g, top }) => (top ? null : inch(g, 'Length', 'Outseam Length', 'Outseam')),
  'size - measuring unit': ({ g }) => (g ? 'Inches' : null),
  department: ({ a, master }) => master(GENDER_LABELS[a.gender]),
  'material type [fashion]': ({ at, master }) => master(at.fabricComposition?.raw, at.material),
  'fabric type': ({ at, master }) => master(at.fabricComposition?.raw, at.material),
  'fabric composition': ({ at }) => at.fabricComposition?.raw ?? title(at.material),
  'fabric care': ({ at, master }) => master(washCare(at.washCare)),
  materialcaredescription: ({ at }) => washCare(at.washCare),
  color: ({ a, master }) => master(a.color),
  'brand color': ({ a }) => a.color,
  occasion: ({ at, master }) => master(at.occasion),
  'usage [tops]': ({ at, master }) => master(at.occasion),
  'sleeve type [fashion]': ({ at, master }) => (at.sleeve === 'three quarter' ? '3/4th Sleeves' : master(...alt(at.sleeve, 'sleeves'))),
  'neck type [fashion]': ({ at, master }) => master(...alt(at.neck, 'neck', 'collar')),
  closure: ({ at, master }) => master(at.closure),
  pattern: ({ at, master }) => master(at.pattern),
  'number of pockets': ({ at }) => at.pockets,
  stylegroupid: ({ a }) => a.id,
  'country of origin': ({ a, master }) => master(a.countryOfOrigin),
  'variation theme': () => 'Size',
  'product type-fashion [inorbit]': ({ a }) => PRODUCT_TYPE[a.garment],
  'category hierarchy [tops-inorbit]': ({ a }) => hierarchy(a),
  isreturnable: ({ a }) => (a.returnPolicy ? (/no return/i.test(a.returnPolicy) ? 'No Return/Exchange' : 'Yes') : null),
  returnpolicy: ({ a }) => a.returnPolicy,
  'website url': ({ a }) => a.url,
  inventory: ({ size }) => size?.count,
  'size chart available': ({ a }) => (a.sizeGuide?.table?.length ? 'Yes' : 'No'),
  'sizechart url': ({ a }) => a.sizeGuide?.imageUrl,
  'style code': ({ a }) => a.styleCode,
};
for (let i = 1; i <= 30; i++) FIELDS[`skuimg${i}`] = ({ a }) => a.images?.[i - 1];

const link = (url) => (url ? { text: url, hyperlink: url } : NA);
const PRICELENS = [
  ...PLATFORMS.flatMap(({ key, label }) => [
    [`${label} Price`, `Selling price of the identical product on ${label}`, (r) => r.competitors?.[key]?.price],
    [`${label} Match`, `Whether ${label} sells the identical product (only a proven match carries a price)`, (r) => r.competitors?.[key]?.statusLabel],
    [`${label} Link`, `The identical product's page on ${label}`, (r) => link(r.competitors?.[key]?.url)],
  ]),
  ['Lowest Competitor Price', 'Cheapest proven competitor price', (r) => r.lowestCompetitorPrice],
  ['Price Gap (Rs)', 'Tata CLiQ price minus the lowest competitor price (above 0: a competitor is cheaper)', (r) => r.priceGap],
  ['Price Gap (%)', 'Price gap as a share of the Tata CLiQ price', (r) => r.priceGapPercent],
  ['Price Position', 'Tata CLiQ cheapest, Parity or Undercut', (r) => r.position],
  ['Checked On', 'When the three sites were compared', (r) => (r.matchedAt ? r.matchedAt.slice(0, 10) : null)],
];

const cellText = (c) => {
  const v = c.value;
  if (v == null) return '';
  if (typeof v === 'object') return String(v.richText ? v.richText.map((t) => t.text).join('') : v.text ?? v.result ?? '');
  return String(v);
};

/**
 * @param rows      export rows (toExportRow / unavailableRow), one per product, in order
 * @param anchorOf  id → the saved CLIQ product, or null
 */
export async function buildCatalogue(rows, { template, anchorOf }) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(template);
  const ws = wb.worksheets[0];
  const masters = wb.getWorksheet('Masters');
  const width = ws.columnCount;
  const HEAD = 5; // field name, type, constraint, template id, instruction

  // Which columns a Variant / Style row fills: mandatory, or filled in the sample.
  const names = [];
  const variantCols = new Set();
  const styleCols = new Set();
  for (let c = 2; c <= width; c++) {
    names[c] = cellText(ws.getRow(1).getCell(c)).trim().toLowerCase();
    if (/mandatory/i.test(cellText(ws.getRow(3).getCell(c)))) variantCols.add(c);
  }
  const classCol = names.indexOf('sku classification');
  for (let r = HEAD + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const isStyle = classCol > 0 && /^style$/i.test(cellText(row.getCell(classCol)));
    row.eachCell((cell, c) => { if (c > 1 && cellText(cell)) (isStyle ? styleCols : variantCols).add(c); });
  }
  // Columns the template leaves blank but we can fill: written only when we have the value.
  const extraCols = new Set();
  for (let c = 2; c <= width; c++) if (FIELDS[names[c]] && !variantCols.has(c) && !styleCols.has(c)) extraCols.add(c);
  if (ws.rowCount > HEAD) ws.spliceRows(HEAD + 1, ws.rowCount - HEAD);

  const masterCache = new Map();
  const masterOf = (c) => {
    if (!masters) return new Map();
    if (!masterCache.has(c)) {
      const m = new Map();
      for (let r = 1; r <= masters.rowCount; r++) { const t = cellText(masters.getRow(r).getCell(c)); if (t) m.set(norm(t), t); }
      masterCache.set(c, m);
    }
    return masterCache.get(c);
  };

  // PriceLens columns, styled like the template's own header.
  const extra = PRICELENS.map((p, i) => ({ col: width + 1 + i, name: p[0], help: p[1], value: p[2] }));
  for (const x of extra) {
    [x.name, 'Text Field', 'Optional', null, `PriceLens: ${x.help}`].forEach((v, i) => {
      const cell = ws.getRow(i + 1).getCell(x.col);
      cell.value = v;
      cell.style = { ...ws.getRow(i + 1).getCell(width).style };
    });
    ws.getColumn(x.col).width = /Link/.test(x.name) ? 40 : 16;
  }

  const variants = [];
  const styles = [];
  for (const row of rows) {
    const a = anchorOf(row.id) || { id: row.id, title: row.title || NA, brand: row.brand };
    const base = { a, at: a.attributes || {}, top: TOPS.has(a.garment) };
    const sizes = a.inventory?.length ? a.inventory : (a.sizes || []).map((s) => ({ size: s }));
    for (const size of sizes) {
      const g = (a.sizeGuide?.table || []).find((t) => normalizeSize(t.size) === normalizeSize(size.size) || normalizeSize(t.brandSize) === normalizeSize(size.size));
      variants.push({ ctx: { ...base, size, g }, row });
    }
    styles.push({ ctx: base, row });
  }

  let r = HEAD;
  for (const { ctx, row } of [...variants, ...styles]) {
    const out = ws.getRow(++r);
    const cols = ctx.size ? variantCols : styleCols;
    for (const c of ctx.size ? [...variantCols, ...extraCols] : cols) {
      const fn = FIELDS[names[c]];
      const master = (...vals) => {
        const m = masterOf(c);
        for (const v of vals) if (v && m.get(norm(v))) return m.get(norm(v));
        return title(vals.find(Boolean)) ?? null;
      };
      const v = fn ? fn({ ...ctx, master }) : null;
      if (v != null && v !== '') out.getCell(c).value = v;
      else if (cols.has(c)) out.getCell(c).value = NA;
    }
    for (const x of extra) { const v = x.value(row); out.getCell(x.col).value = v == null || v === '' ? NA : v; }
  }
  ws.autoFilter = { from: { row: HEAD, column: 1 }, to: { row: Math.max(r, HEAD), column: width + extra.length } };

  // The competitor size-chart comparison has no home in the template: its own sheet.
  writeSizeChartSheet(wb, rows);
  return wb.xlsx.writeBuffer();
}
