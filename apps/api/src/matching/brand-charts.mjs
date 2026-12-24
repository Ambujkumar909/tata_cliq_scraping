/**
 * A size chart for a product sold on Ajio, when Ajio's own is not at hand.
 *
 * Ajio prints its chart on a page that does not answer the engine. The same
 * garment, or the same brand's same cut, is often measured on Myntra, and those
 * charts are read with every comparison. The first of these that exists is used:
 *
 *   own           Ajio's own chart: on the listing, pasted, or from the brand's file.
 *   same_product  the chart on the Myntra listing of the same product. Both
 *                 listings must be proven to be this product.
 *   brand         the brand's chart for the same gender, category and fit, from
 *                 Myntra listings already compared. At least three separate
 *                 listings must agree on every number shown.
 *   missing       none of them: it goes to the review list.
 *
 * Only "own" is what Ajio publishes. The other two say how the garment is
 * measured, never what Ajio's page says, so they take no part in finding size
 * differences and are never counted as Ajio charts.
 *
 * Nothing here asks a shop for anything, and a lookup takes microseconds:
 * charts are filed as comparisons are saved.
 */
import { detectFit, stripBrand } from '../lib/normalize.mjs';
import { chartKeyOf, isOneSize, pastedChartFor } from './chart-store.mjs';
import { readChart, sizeOrder, axisOrder } from './sizechart.mjs';
import { decisionOn } from './decisions.mjs';
import { isProven } from './proof.mjs';

const ENOUGH = 3;             // listings that must agree, for every number
const AGREE_SHARE = 0.75;     // of the listings that measure the same things
export const WITHIN_CM = 1;   // "the same measurement"
const LOOK_AT = 60;           // the newest listings of a very large brand

// Footwear has no fit; for everything else a brand cuts one chart per fit.
const NO_FIT = new Set(['heels', 'flats', 'sandals', 'boots', 'loafers', 'shoes']);

/**
 * What a brand chart is filed and looked up under. The fit may be said in the
 * title, in the listing's own details, or by Tata CLiQ for the same product.
 * Without one there is no key: brand and category alone are not enough.
 */
const keys = new WeakMap(); // match -> its key: read on every list request, and it never changes
function keyFor(m, anchor) {
  if (!keys.has(m)) keys.set(m, { brand: readKey(m, anchor), group: chartKeyOf(m.product, anchor)?.key ?? null });
  return keys.get(m).brand;
}
/** A person said this product's group needs no chart. */
const notNeeded = (m, anchor) => { keyFor(m, anchor); return Boolean(decisionOn(`chart|${keys.get(m).group}`)); };
function readKey(m, anchor) {
  const k = chartKeyOf(m.product, anchor);
  if (!k?.gender) return null;
  const fit = k.fit ?? [m.attributes?.fit, stripBrand(anchor.title || '', anchor.brand || ''), anchor.attributes?.fit].map((x) => (x ? detectFit(String(x)) : null)).find(Boolean) ?? null;
  if (!fit && !NO_FIT.has(k.category)) return null;
  return [k.key.split('|')[0], k.gender, k.category, fit ?? '-'].join('|');
}

const byListing = new Map(); // Myntra listing -> { id, key, url, at, sizes, products }
const byKey = new Map();     // brand|gender|category|fit -> Set of listing ids
const listingOfProduct = new Map(); // Tata CLiQ product -> Myntra listing
const answers = new Map();   // key -> the brand chart, worked out once

/** A chart as size -> measurement -> [low, high] in cm, body and garment apart. Sizes keep the labels the listing gives them. */
export function cellsOf(guide) {
  const sizes = new Map();
  for (const r of readChart(guide, 'myntra').rows) {
    const m = new Map(Object.entries(r.m).map(([k, v]) => [k, v.cmRange]));
    if (m.size && !sizes.has(r.names.label)) sizes.set(r.names.label, { label: r.label, brandSize: r.brandSize, m });
  }
  return sizes;
}

function drop(cliqId) {
  const id = listingOfProduct.get(cliqId), l = byListing.get(id);
  listingOfProduct.delete(cliqId);
  if (!l) return;
  l.products.delete(cliqId);
  if (l.products.size) return;
  byListing.delete(id);
  byKey.get(l.key)?.delete(id);
  answers.delete(l.key);
}

/** File the Myntra chart of a saved comparison; a pair that is no longer proven takes its chart back. */
export function learnChart(cmp) {
  const a = cmp?.anchor, m = cmp?.competitors?.myntra;
  if (!a?.id) return;
  const p = isProven(m) && m.product?.sizeGuide?.table?.length ? m.product : null;
  const key = p && !isOneSize(p, a) ? keyFor(m, a) : null;
  const id = key && p.id ? String(p.id) : null, had = byListing.get(id);
  if (listingOfProduct.get(a.id) !== id) drop(a.id);
  if (!id) return;
  const at = p.priceAt ?? cmp.matchedAt ?? null;
  if (had && had.key === key && had.guide === p.sizeGuide) { had.products.add(a.id); listingOfProduct.set(a.id, id); return; }
  const sizes = cellsOf(p.sizeGuide);
  if (!sizes.size) return;
  if (had && had.key !== key) { byKey.get(had.key)?.delete(id); answers.delete(had.key); }
  byListing.set(id, { id, key, url: p.url ?? null, at, guide: p.sizeGuide, sizes, products: new Set([...(had?.products ?? []), a.id]) });
  if (!byKey.has(key)) byKey.set(key, new Set());
  byKey.get(key).add(id);
  listingOfProduct.set(a.id, id);
  answers.delete(key);
}

const gap = (a, b) => Math.max(0, Math.max(a[0], b[0]) - Math.min(a[1], b[1]));
/** true: every shared number agrees. false: one does not. null: they measure nothing in common. */
export function agree(a, b) {
  let shared = 0;
  for (const [size, x] of a) for (const [k, v] of x.m) {
    const w = b.get(size)?.m.get(k);
    if (!w) continue;
    if (gap(v, w) > WITHIN_CM + 0.02) return false; // 0.02: inches rounded to two places
    shared++;
  }
  return shared ? true : null;
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };

/**
 * The chart several listings agree on.
 * @returns {{ sizes: Map, listings: object[] } | { reason: 'too_few'|'differ' }}
 */
export function consensus(listings) {
  const all = [...listings].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, LOOK_AT);
  if (all.length < ENOUGH) return { reason: 'too_few' };
  let best = [], comparable = 0;
  for (const seed of all) {
    const group = [seed];
    let others = 0;
    for (const o of all) {
      if (o === seed) continue;
      const same = agree(seed.sizes, o.sizes);
      if (same === null) continue;
      others++;
      if (same && group.every((g) => agree(g.sizes, o.sizes) !== false)) group.push(o);
    }
    if (group.length > best.length) { best = group; comparable = others + 1; }
  }
  if (comparable < ENOUGH) return { reason: 'too_few' };
  if (best.length < ENOUGH || best.length / comparable < AGREE_SHARE) return { reason: 'differ' };
  const sizes = new Map();
  for (const name of new Set(best.flatMap((l) => [...l.sizes.keys()]))) {
    const rows = best.map((l) => l.sizes.get(name)).filter(Boolean), m = new Map();
    for (const k of new Set(rows.flatMap((r) => [...r.m.keys()]))) {
      const v = rows.map((r) => r.m.get(k)).filter(Boolean);
      if (v.length >= ENOUGH) m.set(k, [median(v.map((x) => x[0])), median(v.map((x) => x[1]))]);
    }
    const brand = new Set(rows.map((r) => r.brandSize));
    if (m.size) sizes.set(name, { label: rows[0].label, brandSize: brand.size === 1 ? rows[0].brandSize : null, m });
  }
  return sizes.size ? { sizes, listings: best } : { reason: 'too_few' };
}

/** The brand's chart for one key; the same object until a chart under that key changes. */
export function brandChart(key) {
  if (!answers.has(key)) answers.set(key, consensus([...(byKey.get(key) ?? [])].map((id) => byListing.get(id))));
  return answers.get(key);
}

const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;
function table(sizes) {
  return [...sizes].sort(([a], [b]) => sizeOrder(a, b)).map(([, r]) => ({
    size: r.label, brandSize: r.brandSize && r.brandSize !== r.label ? r.brandSize : null,
    measurements: [...r.m].map(([k, [lo, hi]]) => {
      const [name, measures] = k.split('|');
      return { name, measures, cm: round((lo + hi) / 2, 1), inch: round((lo + hi) / 5.08, 2), ...(hi - lo > 0.05 ? { cmRange: [round(lo, 1), round(hi, 1)], inchRange: [round(lo / 2.54, 2), round(hi / 2.54, 2)] } : {}) };
    }).sort((x, y) => axisOrder(x.name) - axisOrder(y.name) || x.name.localeCompare(y.name)),
  }));
}

const WHY = {
  too_few: 'Fewer than three Myntra listings of this brand, gender, category and fit have been compared.',
  differ: 'Myntra listings of this brand, gender, category and fit do not agree on the measurements.',
  no_key: 'The listing does not say its fit, so no brand chart can be chosen for it.',
};

/**
 * The size chart to use for the Ajio listing of a comparison, with where it
 * comes from. null when there is no proven Ajio listing, or the product comes in one size.
 */
export function ajioChartOf(cmp) {
  const a = cmp?.anchor, m = cmp?.competitors?.ajio;
  if (!a || !isProven(m) || isOneSize(m.product, a)) return null;
  const page = m.product?.sizeGuide?.table?.length ? m.product.sizeGuide : null;
  const added = page ? null : pastedChartFor('ajio', m.product, a);
  if (page || added?.guide) {
    const s = added?.source;
    return { route: 'own', via: !s ? 'page' : s.via, ajioOwn: true, source: !s ? 'Ajio product page' : s.via === 'brand_file' ? "The brand's file" : s.shared ? 'Ajio product page, same brand, category and fit' : 'Ajio product page, added by a person',
      listings: 1, links: s?.url ? [s.url] : m.product?.url ? [m.product.url] : [], readAt: s?.at ?? cmp.matchedAt ?? null, sizes: table(cellsOf(page ?? added.guide)) };
  }
  const twin = cmp.competitors?.myntra;
  if (isProven(twin) && twin.product?.sizeGuide?.table?.length) {
    const sizes = cellsOf(twin.product.sizeGuide);
    if (sizes.size) return { route: 'same_product', via: 'myntra_same', ajioOwn: false, source: 'Same product on Myntra', listings: 1, links: [twin.product.url].filter(Boolean), readAt: twin.product.priceAt ?? cmp.matchedAt ?? null, sizes: table(sizes) };
  }
  const key = keyFor(m, a), found = key ? brandChart(key) : { reason: 'no_key' };
  if (found.sizes) {
    return { route: 'brand', via: 'myntra_brand', ajioOwn: false, source: `Brand chart, from ${found.listings.length} Myntra listings`, listings: found.listings.length,
      links: found.listings.map((l) => l.url).filter(Boolean).slice(0, 10), readAt: found.listings.map((l) => l.at).filter(Boolean).sort()[0] ?? null, sizes: table(found.sizes) };
  }
  if (notNeeded(m, a)) return null;
  return { route: 'missing', via: null, ajioOwn: false, source: 'Size chart missing', listings: 0, links: [], readAt: null, sizes: [], reason: found.reason, message: WHY[found.reason] };
}

/** What a saved row depends on besides its own comparison: the same value means nothing changed. */
export function brandChartSeen(cmp) {
  const m = cmp?.competitors?.ajio, key = isProven(m) ? keyFor(m, cmp.anchor) : null;
  if (isProven(m) && notNeeded(m, cmp.anchor)) return 'not_needed';
  return key && byKey.has(key) ? brandChart(key) : null;
}

/**
 * How good the brand route is, on the charts already held: hide each Myntra
 * chart, work it out from the others of its brand, gender, category and fit,
 * and compare. Colours of one style count as separate listings, as they do in use.
 */
export function measureBrandCharts() {
  const out = { charts: byListing.size, groups: byKey.size, predicted: 0, allRight: 0, cells: 0, cellsRight: 0, cellsMissing: 0, notPredicted: { too_few: 0, differ: 0 }, wrong: [] };
  for (const l of byListing.values()) {
    const c = consensus([...byKey.get(l.key)].filter((id) => id !== l.id).map((id) => byListing.get(id)));
    if (!c.sizes) { out.notPredicted[c.reason]++; continue; }
    let shared = 0, off = 0;
    for (const [size, r] of l.sizes) for (const [k, v] of r.m) {
      const p = c.sizes.get(size)?.m.get(k);
      if (!p) { out.cellsMissing++; continue; }
      shared++;
      if (gap(v, p) > WITHIN_CM + 0.02) off++;
    }
    if (!shared) { out.notPredicted.too_few++; continue; }
    out.predicted++; out.cells += shared; out.cellsRight += shared - off;
    if (off) out.wrong.push({ listing: l.url ?? l.id, key: l.key, off, of: shared }); else out.allRight++;
  }
  return out;
}

/** The share of proven Ajio products whose chart comes by each route. */
export function chartRoutes(comparisons) {
  const n = { products: 0, own: 0, same_product: 0, brand: 0, missing: 0 };
  for (const c of comparisons) { const x = ajioChartOf(c); if (x) { n.products++; n[x.route]++; } }
  return n;
}

/** True while no route gives the Ajio listing of this comparison a chart. */
export const chartIsMissing = (cmp) => ajioChartOf(cmp)?.route === 'missing';
