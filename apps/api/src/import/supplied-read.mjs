/**
 * Reads a file of Ajio data that someone supplied: a brand's own form (fabric,
 * fit, wash care, size chart) or a data supplier's file (price, MRP, discount,
 * stock, rating).
 *
 * Column names vary by supplier, so they are recognised, never assumed: two
 * columns that could both be the price is an error, not a choice made here.
 * Every row is checked on its own. A row with one bad value is rejected whole,
 * with the reason in plain words, because a row that is wrong once is not to
 * be trusted for the rest. Nothing is saved by this module.
 */
import { parseCliqProductId } from '../sources/tatacliq.mjs';
import { listingOf } from '../matching/chart-store.mjs';
import { readPastedChart } from '../matching/chart-paste.mjs';
import { unitOf } from '../lib/format.mjs';
import { readGrid } from './grid.mjs';

export const KINDS = ['brand', 'supplier'];

const FIELDS = {
  link: { label: 'Ajio product link', names: ['ajio product link', 'ajio link', 'ajio url', 'ajio product url', 'product url', 'product link', 'url', 'link', 'ajio code', 'ajio product code'] },
  cliqId: { label: 'Tata CLiQ listing ID', names: ['tata cliq listing id', 'tata cliq id', 'tata cliq link', 'tata cliq url', 'cliq id', 'cliq url', 'cliq link', 'listing id'] },
  brand: { label: 'Brand', names: ['brand', 'brand name'] },
  // From a data supplier
  price: { label: 'Selling price', kind: 'supplier', names: ['price', 'selling price', 'sale price', 'offer price', 'final price', 'current price', 'discounted price'] },
  mrp: { label: 'MRP', kind: 'supplier', names: ['mrp', 'original price', 'list price', 'initial price', 'strike price', 'max price'] },
  discount: { label: 'Discount', kind: 'supplier', names: ['discount', 'discount percent', 'discount percentage', 'percent off'] },
  stock: { label: 'Stock', kind: 'supplier', names: ['stock', 'in stock', 'availability', 'stock status', 'is in stock'] },
  sizes: { label: 'Sizes in stock', kind: 'supplier', names: ['sizes in stock', 'available sizes', 'sizes available'] },
  rating: { label: 'Rating', kind: 'supplier', names: ['rating', 'average rating', 'avg rating', 'stars'] },
  ratingCount: { label: 'Number of ratings', kind: 'supplier', names: ['number of ratings', 'ratings count', 'rating count', 'reviews count', 'review count', 'total ratings'] },
  readAt: { label: 'Read at', kind: 'supplier', names: ['read at', 'collected at', 'collected on', 'scraped at', 'timestamp', 'crawl date', 'crawled at', 'captured at', 'date'] },
  // From a brand
  gender: { label: 'Gender', kind: 'brand', names: ['gender'] },
  category: { label: 'Category', kind: 'brand', names: ['category', 'product type'] },
  fit: { label: 'Fit', kind: 'brand', names: ['fit', 'fit type'] },
  fabric: { label: 'Fabric', kind: 'brand', names: ['fabric', 'fabric composition', 'material', 'composition'] },
  washCare: { label: 'Wash care', kind: 'brand', names: ['wash care', 'care instructions', 'care'] },
  size: { label: 'Size', kind: 'brand', names: ['size', 'brand size'] },
  unit: { label: 'Unit', kind: 'brand', names: ['unit', 'units'] },
  basis: { label: 'Measured on', kind: 'brand', names: ['measured on', 'measurement type', 'garment or body'] },
};
const BY_NAME = new Map(Object.entries(FIELDS).flatMap(([field, f]) => f.names.map((n) => [n, field])));
/** What a brand can measure. The names the size chart comparison lines up on. */
export const MEASURES = ['Chest', 'Waist', 'Hip', 'Shoulder', 'Length', 'Sleeve Length', 'Inseam', 'Outseam', 'Front Rise', 'Thigh', 'Neck', 'Foot Length'];
const MEASURE_NAMES = new Map(MEASURES.map((m) => [m.toLowerCase(), m]));

const headName = (h) => String(h ?? '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const blank = (v) => v == null || /^(?:-|–|—|n\/?a|null|none|nil)$/i.test(String(v).trim());
const text = (v, max = 300) => (blank(v) ? null : String(v).replace(/\s+/g, ' ').trim().slice(0, max));
const shown = (v) => `"${String(v instanceof Date ? v.toISOString().slice(0, 10) : v).slice(0, 40)}"`;

class Bad extends Error {}
const bad = (m) => { throw new Bad(m); };

function money(v, label) {
  if (blank(v)) return null;
  const s = String(v).replace(/^\s*(?:₹|rs\.?|inr)\s*/i, '').replace(/\s*(?:\/-|₹|inr)\s*$/i, '').trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{2,3})+)(?:\.\d{1,2})?$/.test(s)) bad(`${label} is ${shown(v)}, which is not an amount in rupees.`);
  const n = Number(s.replace(/,/g, ''));
  if (n <= 0) bad(`${label} is ${shown(v)}. Leave it empty if it isn't known.`);
  return n;
}

function stockOf(v) {
  if (blank(v)) return null;
  const s = String(v).trim().toLowerCase().replace(/^https?:\/\/schema\.org\//, '').replace(/[_-]+/g, ' ');
  if (/^(true|yes|y|in ?stock|available|limited stock|low stock)$/.test(s)) return true;
  if (/^(false|no|n|out ?of ?stock|sold out|unavailable|not available)$/.test(s)) return false;
  if (/^\d+$/.test(s)) return Number(s) > 0;
  return bad(`Stock is ${shown(v)}. Write "In stock" or "Out of stock".`);
}

function ratingOf(v, count) {
  if (blank(v)) return null;
  const n = Number(String(v).replace(/\s*(?:\/\s*5|out of 5|★)\s*$/i, ''));
  if (!Number.isFinite(n) || n < 0 || n > 5) bad(`Rating is ${shown(v)}. It should be from 0 to 5.`);
  return n === 0 && !count ? null : n;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const IST = 5.5 * 3600_000;
/** When a value was read. No zone in the file means Indian time. A date that could be two dates is refused. */
export function readTime(v, now = Date.now()) {
  if (blank(v)) return null;
  let t = NaN, m;
  const s = String(v).trim();
  const at = (y, mo, d, h = 0, mi = 0, sec = 0) => {
    const x = Date.UTC(y, mo - 1, d, h, mi, sec);
    return new Date(x).getUTCDate() === d && mo >= 1 && mo <= 12 && h < 24 && mi < 60 ? x - IST : NaN;
  };
  const clock = (h, mi, sec, ap) => (h == null ? [] : [(Number(h) % (ap ? 12 : 24)) + (/pm/i.test(ap || '') ? 12 : 0), Number(mi), Number(sec) || 0]);
  const TIME = '(?:[T ,]+(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?\\s*(am|pm)?)?$';
  if (v instanceof Date) t = v.getTime() - IST; // Excel dates carry no zone
  else if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) t = Date.parse(s);
  else if ((m = s.match(new RegExp(`^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})${TIME}`, 'i')))) t = at(+m[1], +m[2], +m[3], ...clock(m[4], m[5], m[6], m[7]));
  else if ((m = s.match(new RegExp(`^(\\d{1,2})[ -]([a-z]{3})[a-z]*[ -,]+(\\d{4})${TIME}`, 'i')))) t = at(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1], ...clock(m[4], m[5], m[6], m[7]));
  else if ((m = s.match(new RegExp(`^(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4})${TIME}`, 'i')))) {
    const a = +m[1], b = +m[2];
    if (a <= 12 && b <= 12 && a !== b) bad(`The date ${shown(v)} could be read two ways. Write it as year-month-day, like ${m[3]}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}.`);
    t = a > 12 || a === b ? at(+m[3], b, a, ...clock(m[4], m[5], m[6], m[7])) : at(+m[3], a, b, ...clock(m[4], m[5], m[6], m[7]));
  }
  if (!Number.isFinite(t)) bad(`"Read at" is ${shown(v)}, which is not a date and time.`);
  if (t > now + 10 * 60_000) bad(`"Read at" is ${shown(v)}, which is in the future.`);
  return new Date(t).toISOString();
}

/** The product a row is about. */
function whichListing(v) {
  if (blank(v)) bad('There is no Ajio link.');
  const where = listingOf(v);
  if (where) return where;
  const code = String(v).trim();
  if (/^\d{6,}_[a-z0-9]+$/i.test(code)) return { platform: 'ajio', listing: code.toLowerCase(), url: `https://www.ajio.com/p/${code.toLowerCase()}` };
  return bad(`${shown(v)} is not an Ajio product page. The address should be on ajio.com and end in /p/ and a code.`);
}

function cliqOf(v) {
  if (blank(v)) return null;
  return parseCliqProductId(String(v)) ?? bad(`${shown(v)} is not a Tata CLiQ product.`);
}

function supplierRow(get) {
  const where = whichListing(get('link'));
  const price = money(get('price'), 'The selling price'), mrp = money(get('mrp'), 'The MRP');
  if (price != null && mrp != null && price > mrp) bad(`The selling price (₹${price}) is higher than the MRP (₹${mrp}).`);
  const count = blank(get('ratingCount')) ? null : Number(String(get('ratingCount')).replace(/,/g, ''));
  if (count != null && !(Number.isInteger(count) && count >= 0)) bad(`The number of ratings is ${shown(get('ratingCount'))}, which is not a whole number.`);
  const values = { price, mrp, discountPercent: null, inStock: stockOf(get('stock')), sizes: null, rating: ratingOf(get('rating'), count), ratingCount: count };

  const worked = price != null && mrp != null ? ((mrp - price) / mrp) * 100 : null;
  if (!blank(get('discount'))) {
    const said = Number(String(get('discount')).replace(/%|\boff\b/gi, '').trim());
    if (!Number.isFinite(said) || said < 0 || said >= 100) bad(`The discount is ${shown(get('discount'))}, which is not a percentage.`);
    // A percent cell in Excel holds 0.4 for 40%.
    if (worked != null && Math.abs(said - worked) > 2 && Math.abs(said * 100 - worked) > 2) bad(`The discount (${said}%) does not fit the price and MRP, which make it ${Math.round(worked)}%.`);
    if (worked == null) {
      if (said > 0 && said < 1) bad(`The discount is ${shown(get('discount'))}. Write it as a percentage, or give the MRP.`);
      values.discountPercent = said;
    }
  }
  if (worked != null) values.discountPercent = Math.round(worked * 10) / 10;
  if (!blank(get('sizes'))) {
    const list = String(get('sizes')).split(/[,|;/]+/).map((s) => s.replace(/["'[\]]/g, '').trim()).filter(Boolean);
    if (!list.length || list.length > 60 || list.some((s) => s.length > 12)) bad(`Sizes in stock is ${shown(get('sizes'))}. Write the sizes with commas between them.`);
    values.sizes = list;
    if (values.inStock === false) bad('The row says out of stock and also lists sizes in stock.');
  }
  if (Object.values(values).every((v) => v == null)) bad('The row has a link and no data.');
  const readAt = readTime(get('readAt')) ?? bad('There is no "Read at" date, so nobody can tell whether the price is today\'s.');
  return { ...where, cliqId: cliqOf(get('cliqId')), brand: text(get('brand'), 80), values, readAt };
}

function fabricOf(v) {
  const s = text(v);
  const parts = [...(s ?? '').matchAll(/(\d+(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1]));
  const sum = parts.reduce((a, b) => a + b, 0);
  // Two parts of a garment, such as shell and lining, each add up to 100.
  if (parts.length && (sum < 99 || Math.abs(sum - Math.round(sum / 100) * 100) > 1)) bad(`The fabric adds up to ${sum}%, not 100%.`);
  return s;
}

/** One product of the brand form: its first row has the details, the rows under it the other sizes. */
function brandProduct(rows) {
  const first = (field) => rows.map((r) => r.get(field)).find((v) => !blank(v)) ?? null;
  const same = (field, label) => {
    const all = [...new Set(rows.map((r) => text(r.get(field))).filter(Boolean).map((v) => v.toLowerCase()))];
    if (all.length > 1) bad(`${label} is not the same on every row of this product: ${all.map(shown).join(' and ')}.`);
    return text(first(field));
  };
  const where = whichListing(first('link'));
  const values = { fabric: fabricOf(same('fabric', 'Fabric')), fit: same('fit', 'Fit'), washCare: same('washCare', 'Wash care') };
  const about = { brand: same('brand', 'Brand'), gender: same('gender', 'Gender')?.toLowerCase() ?? null, category: same('category', 'Category'), fit: values.fit };
  if (!about.brand) bad('There is no brand.');
  if (about.gender && !['men', 'women', 'boys', 'girls', 'unisex', 'kids'].includes(about.gender)) bad(`Gender is ${shown(about.gender)}. Use Men, Women, Boys, Girls, Unisex or Kids.`);

  const used = MEASURES.filter((m) => rows.some((r) => !blank(r.measure(m))));
  let chart = null;
  if (used.length) {
    const unit = unitOf(same('unit', 'Unit') ?? '') ?? bad('Say whether the measurements are in inches or cm.');
    const on = same('basis', 'Measured on')?.toLowerCase() ?? '';
    const basis = /^garment/.test(on) ? 'garment' : /^body/.test(on) ? 'body' : bad('Say whether the garment or the body was measured.');
    const sized = rows.filter((r) => used.some((m) => !blank(r.measure(m))));
    if (sized.some((r) => blank(r.get('size')))) bad('A row has measurements and no size.');
    chart = readPastedChart({ unit, basis, text: [['Size', ...used], ...sized.map((r) => [r.get('size'), ...used.map((m) => r.measure(m) ?? '')])].map((r) => r.join('\t')).join('\n') });
    if (!chart.savable) bad(chart.errors[0] ?? 'The size chart could not be read.');
    if (!about.category) bad('Add the category, so the size chart is filed correctly.');
  }
  if (!chart && Object.values(values).every((v) => v == null)) bad('The row has a link and no data.');
  return { ...where, cliqId: cliqOf(first('cliqId')), brand: about.brand, about, values, chart };
}

/** The sheet and row that hold the headings: the row that names most known columns, the link among them. */
function findHeader(sheets, kind) {
  let best = null;
  for (const sheet of sheets) {
    for (const [i, r] of sheet.rows.slice(0, 15).entries()) {
      const cols = r.cells.map((c, col) => {
        const n = headName(c), field = BY_NAME.get(n);
        if (field && (!FIELDS[field].kind || FIELDS[field].kind === kind)) return { col, head: String(c), field };
        return kind === 'brand' && MEASURE_NAMES.has(n) ? { col, head: String(c), measure: MEASURE_NAMES.get(n) } : { col, head: c == null ? null : String(c) };
      });
      const known = cols.filter((c) => c.field || c.measure);
      if (known.some((c) => c.field === 'link') && known.length > 1 && known.length > (best?.known.length ?? 0)) best = { sheet, i, cols, known };
    }
  }
  return best;
}

/**
 * @returns {Promise<{ error?: string, message?: string, sheet, columns, ignoredColumns, rowsRead, accepted: object[], rejected: {row, listing, reason}[], repeated: number, warnings: object[] }>}
 */
export async function readSuppliedFile(buffer, filename, kind) {
  const found = findHeader(await readGrid(buffer, filename), kind);
  if (!found) {
    return { error: 'columns_not_found', message: `No heading row was found. The file needs "${FIELDS.link.label}" and at least one of ${kind === 'brand' ? 'Fabric, Fit, Wash care or the measurements' : 'Selling price, MRP, Stock or Rating'}.` };
  }
  const { sheet, i, cols, known } = found;
  for (const key of ['field', 'measure']) {
    const twice = known.find((c, n) => c[key] && known.findIndex((o) => o[key] === c[key]) !== n);
    if (twice) {
      const both = known.filter((c) => c[key] === twice[key]).map((c) => `"${c.head}"`).join(' and ');
      return { error: 'columns_unclear', message: `The columns ${both} could both be ${FIELDS[twice.field]?.label ?? twice.measure}. Remove or rename the ones that are not.` };
    }
  }
  if (kind === 'supplier' && !known.some((c) => c.field === 'readAt')) {
    return { error: 'read_time_missing', message: 'The file has no "Read at" column. Each row needs the date and time its values were read from Ajio.' };
  }

  const at = Object.fromEntries(known.map((c) => [c.field ?? `m:${c.measure}`, c.col]));
  const rows = sheet.rows.slice(i + 1).map((r) => ({ row: r.row, get: (f) => (f in at ? r.cells[at[f]] ?? null : null), measure: (m) => (`m:${m}` in at ? r.cells[at[`m:${m}`]] ?? null : null) }))
    .filter((r) => known.some((c) => !blank(c.field ? r.get(c.field) : r.measure(c.measure))));

  const out = {
    sheet: sheet.name,
    columns: known.map((c) => ({ heading: c.head, readAs: c.field ? FIELDS[c.field].label : c.measure })),
    ignoredColumns: cols.filter((c) => c.head && !c.field && !c.measure).map((c) => c.head),
    rowsRead: rows.length, accepted: [], rejected: [], repeated: 0, warnings: [],
  };
  const groups = [];
  for (const r of rows) {
    // On the brand form a row with no link belongs to the product above it.
    const link = text(r.get('link'), 2000);
    const last = groups.at(-1);
    if (kind === 'brand' && last && (!link || link === last.link)) last.rows.push(r);
    else groups.push({ link, rows: [r] });
  }
  const byListing = new Map();
  for (const g of groups) {
    const row = g.rows[0].row;
    try {
      const rec = { row, ...(kind === 'brand' ? brandProduct(g.rows) : supplierRow(g.rows[0].get)) };
      for (const w of rec.chart?.warnings ?? []) out.warnings.push({ row, listing: rec.listing, message: w });
      const seen = byListing.get(rec.listing);
      if (!seen) { byListing.set(rec.listing, rec); continue; }
      const differs = JSON.stringify([seen.values, seen.chart?.rows ?? null]) !== JSON.stringify([rec.values, rec.chart?.rows ?? null]);
      if (!differs || (rec.readAt && rec.readAt !== seen.readAt)) {
        out.repeated++;
        if (rec.readAt && rec.readAt > seen.readAt) byListing.set(rec.listing, rec);
      } else if (!seen.clash) {
        seen.clash = true;
        out.rejected.push({ row: seen.row, listing: rec.listing, reason: `Row ${row} gives different values for the same product. Keep the right one.` });
        out.rejected.push({ row, listing: rec.listing, reason: `Row ${seen.row} gives different values for the same product. Keep the right one.` });
      } else out.rejected.push({ row, listing: rec.listing, reason: `Row ${seen.row} gives different values for the same product. Keep the right one.` });
    } catch (err) {
      if (!(err instanceof Bad)) throw err;
      out.rejected.push({ row, listing: null, reason: err.message });
    }
  }
  out.accepted = [...byListing.values()].filter((r) => !r.clash);
  out.rejected.sort((a, b) => a.row - b.row);
  return out;
}
