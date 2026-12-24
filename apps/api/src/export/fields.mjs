/**
 * Every piece of data about a product on each site: its value and where it
 * comes from, or the reason it is empty. The Details sheet, the product screen
 * and the totals at the end of an import all read it from here.
 *
 * What a site does not give is not guessed. Fabric, fit and wash care of a
 * product proven to be the same on Myntra describe the same garment, so they
 * fill Ajio's gap with that source named, and are counted apart from what Ajio
 * itself says.
 */
import { withSupplied } from '../matching/supplied.mjs';
import { ajioChartOf } from '../matching/brand-charts.mjs';
import { sizeChartOf } from '../matching/chart-store.mjs';
import { isProven, needsReview, notChecked } from '../matching/proof.mjs';
import { toExportRow } from './rows.mjs';

export const FIELDS = { mrp: 'MRP', price: 'Selling price', discount: 'Discount', sizes: 'Sizes in stock', stock: 'Stock', fabric: 'Fabric', fit: 'Fit', washCare: 'Wash care', description: 'Description', chart: 'Size chart' };
export const SITE_NAMES = { tatacliq: 'Tata CLiQ', myntra: 'Myntra', ajio: 'Ajio' };
export const MISSING = {
  no_match: 'No match found',
  review: 'Waiting for review',
  not_checked: 'The shop did not answer',
  not_in_search: "Ajio's search does not give it",
  page_not_read: 'The product page could not be read this time',
  not_published: 'Not published by the site',
  picture_only: 'Published as a picture only',
  one_size: 'Not needed, one size',
  no_chart: 'No chart found',
};
const SAME = 'Same product on Myntra';
const GARMENT_FACTS = ['fabric', 'fit', 'washCare'];

const factsOf = (attributes) => ({ fabric: attributes?.fabricComposition?.raw || attributes?.material || null, fit: attributes?.fit || null, washCare: attributes?.washCare || null });
const chartText = (cells) => `${cells.length} ${cells.length === 1 ? 'size' : 'sizes'}`;

/** { tatacliq|myntra|ajio: { result, cells: { field: { value, source? } | { missing } } } } */
export function fieldsOf(raw, row = toExportRow(raw)) {
  const cmp = withSupplied(raw), a = cmp.anchor ?? {}, sc = row.sizeChart ?? sizeChartOf(cmp), out = {};
  for (const site of ['tatacliq', 'myntra', 'ajio']) {
    const own = site === 'tatacliq', m = own ? null : cmp.competitors?.[site], p = own ? a : m?.product;
    const none = own || isProven(m) ? null : needsReview(m) ? 'review' : !m || notChecked(m) ? 'not_checked' : 'no_match';
    const cells = {}, set = (k, value, why, source) => { cells[k] = value != null && value !== '' ? { value, ...(source && { source }) } : { missing: why }; };
    if (none) { for (const k of Object.keys(FIELDS)) cells[k] = { missing: none }; out[site] = { result: none, cells }; continue; }
    const read = own ? a.detailAvailable !== false : m.detailAvailable !== false;
    const gap = site === 'ajio' ? 'not_in_search' : read ? 'not_published' : 'page_not_read';
    const from = (k) => p.sources?.[k]?.source, e = own ? null : row.competitors[site];
    set('mrp', p.mrp, 'not_published', from('mrp'));
    set('price', p.price, 'not_published', from('price'));
    set('discount', own ? row.cliqDiscount : e.discountPercent, 'not_published', from('price'));
    const sizes = own ? row.cliqSizes : e.sizes;
    set('sizes', sizes ? sizes.inStock.join(', ') || 'None in stock' : null, gap, from('sizes'));
    set('stock', p.inStock === true ? 'In stock' : p.inStock === false ? 'Out of stock' : null, gap, from('inStock'));
    const facts = factsOf(own ? a.attributes : m.attributes), twin = cmp.competitors?.myntra;
    const twinFacts = site === 'ajio' && isProven(twin) ? factsOf(twin.attributes) : {};
    for (const k of GARMENT_FACTS) set(k, facts[k] ?? twinFacts[k], gap, facts[k] ? from(k) : twinFacts[k] ? SAME : null);
    set('description', p.description ? String(p.description).replace(/\s+/g, ' ').trim().slice(0, 300) : null, gap);
    if (site === 'ajio') {
      const c = ajioChartOf(cmp);
      if (c?.sizes.length) cells.chart = { value: chartText(c.sizes), source: c.source, ...(c.ajioOwn ? {} : { ajioOwn: false }) };
      else cells.chart = { missing: c ? 'no_chart' : 'one_size' };
    } else {
      const why = sc?.unavailable?.[site];
      const has = p.sizeGuide?.table?.length && !why;
      set('chart', has ? chartText(p.sizeGuide.table) : null, why === 'one_size' ? 'one_size' : why === 'no_table' ? 'picture_only' : read && why !== 'page_unavailable' ? 'not_published' : 'page_not_read');
    }
    out[site] = { result: 'matched', cells };
  }
  return out;
}

/**
 * How much of a set of comparisons is filled in: for each site and field, how
 * many the site itself gives, how many come from another source, and how many
 * are missing for which reason. Competitor fields are counted over proven
 * matches: a product a shop does not sell has no price to miss.
 */
export function completeness(comparisons) {
  const sites = Object.fromEntries(Object.entries(SITE_NAMES).map(([k, label]) => [k, { label, products: 0,
    fields: Object.fromEntries(Object.entries(FIELDS).map(([f, name]) => [f, { label: name, filled: 0, otherSource: 0, missing: 0, reasons: {} }])) }]));
  for (const cmp of comparisons) {
    if (!cmp?.anchor?.id) continue;
    for (const [site, x] of Object.entries(fieldsOf(cmp))) {
      if (x.result !== 'matched') continue;
      const s = sites[site];
      s.products++;
      for (const [f, c] of Object.entries(x.cells)) {
        const t = s.fields[f];
        if (c.missing) { t.missing++; t.reasons[c.missing] = (t.reasons[c.missing] ?? 0) + 1; }
        else if (c.source === SAME || c.ajioOwn === false) t.otherSource++;
        else t.filled++;
      }
    }
  }
  return { sites, reasons: MISSING };
}
