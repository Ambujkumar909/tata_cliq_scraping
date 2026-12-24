/**
 * The product list behind the screens: filter, sort, page and count.
 *
 * Every compared product becomes one small row, worked out once and kept until
 * its comparison changes. A request then walks the rows a single time, which
 * gives the page, the total and the count beside every option together.
 *
 * COUNTS answer "how many would I see if I ticked this": an option is counted
 * under every other filter but not its own group's, so ticking one brand never
 * empties the brand list.
 */
import { toExportRow, compareSizes, categoryOf, genderOf, CATEGORY_LABELS, GENDER_LABELS, sizeAvailability } from './export/rows.mjs';
import { withSupplied } from './matching/supplied.mjs';
import { pastedChartFor, sizeChartOf } from './matching/chart-store.mjs';
import { ajioChartOf, brandChartSeen } from './matching/brand-charts.mjs';
import { isProven, needsReview, notChecked, outcomeOf } from './matching/proof.mjs';
import { colorFamily, normalizeBrand, normalizeText } from './lib/normalize.mjs';
import { priceFreshness } from './lib/freshness.mjs';

const SITES = ['myntra', 'ajio'];
const LABELS = {
  result: { matched: 'Matched', review: 'Waiting for review', no_match: 'No match found', not_checked: 'Not checked' },
  cheapest: { tatacliq: 'Tata CLiQ', myntra: 'Myntra', ajio: 'Ajio', same: 'Same price' },
  position: { undercut: 'A competitor is cheaper', winning: 'Tata CLiQ is cheapest', parity: 'Same price' },
  chart: { same: 'Charts agree', slightly_different: 'Slightly different', different: 'Different', not_comparable: 'Measured differently', missing: 'Ajio chart missing', one_site: 'One site only', none: 'No chart' },
  ajioChart: { own: 'From Ajio', same_product: 'Same product on Myntra', brand: 'Brand chart from Myntra', missing: 'Missing' },
  stock: { in_stock: 'In stock', out_of_stock: 'Out of stock', unknown: 'Not known' },
  priceAge: { today: 'Read in the last 24 hours', week: 'Up to 7 days old', older: 'Older than 7 days' },
  proof: { reviewer: 'Confirmed by a reviewer', same_photos: 'Same photos on both sites', photos: 'Same garment in the photos' },
  flag: { sources_disagree: 'Sources disagree', price_out_of_date: 'Price out of date', chart_different: 'Size chart differs' },
  color: { multi: 'Multicolour', other: 'Other' },
  gender: GENDER_LABELS,
  category: CATEGORY_LABELS,
};
/** The groups a request may filter by, and which row field each reads. A field may hold several values. */
const GROUPS = ['category', 'subCategory', 'brand', 'gender', 'color', 'size', 'result', 'myntra', 'ajio', 'cheapest', 'position', 'chart', 'ajioChart', 'stock', 'priceAge', 'proof', 'flag', 'batch'];
const RANGES = { price: 'price', discount: 'discount', gap: 'gap', gapPercent: 'gapPercent' };
const EMPTY = { ajioChart: ['none', 'No Ajio match'], category: ['unclassified', 'Not classified'], subCategory: ['none', 'Not known'], gender: ['unspecified', 'Not known'], color: ['none', 'Not known'], size: ['none', 'Not known'], cheapest: ['none', 'Nothing to compare'], position: ['none', 'Nothing to compare'], proof: ['none', 'No match yet'], batch: ['none', 'Added by link'], priceAge: ['none', 'No price'] };

/** The product's result, and "waiting for review" beside it when either shop still has a pair to decide. */
const resultsOf = (all) => [...new Set([outcomeOf(all), ...(SITES.some((k) => needsReview(all?.[k])) ? ['review'] : [])])];
const siteResult = (m) => (isProven(m) ? 'matched' : needsReview(m) ? 'review' : !m || notChecked(m) ? 'not_checked' : 'no_match');
function chartState(sc) {
  const s = sc?.summary;
  if (!sc) return 'none';
  if (s?.major) return 'different';
  if (s?.minor) return 'slightly_different';
  if (s?.comparedCells) return 'same';
  return (sc.platforms?.length ?? 0) > 1 ? 'not_comparable' : 'one_site';
}

const kept = new WeakMap(); // comparison -> { seen, chart, row }

/** One comparison as a row. Rebuilt when its data, a supplied file or its pasted chart changed. */
function rowOf(raw) {
  const cmp = withSupplied(raw);
  const chart = pastedChartFor('ajio', cmp.competitors?.ajio?.product, cmp.anchor);
  const learned = brandChartSeen(cmp), hit = kept.get(raw);
  if (hit && hit.cmp === cmp && hit.learned === learned && hit.guide === (chart?.guide ?? null) && hit.conflict === Boolean(chart?.conflict)) return hit.row;

  const a = cmp.anchor, e = toExportRow(raw), sc = sizeChartOf(cmp);
  const category = categoryOf(a), family = colorFamily(a.color) ?? colorFamily(a.title);
  const prices = { tatacliq: a.price ?? null, ...Object.fromEntries(SITES.map((k) => [k, e.competitors[k].price])) };
  const have = Object.entries(prices).filter(([, v]) => typeof v === 'number');
  const low = have.length > 1 ? Math.min(...have.map(([, v]) => v)) : null;
  const lowest = low == null ? [] : have.filter(([, v]) => v === low).map(([k]) => k);
  const proofs = SITES.map((k) => cmp.competitors?.[k]).filter(isProven).map((m) => (m.verification.level === 'human' ? 'reviewer' : ['same_photo', 'shared_photos', 'gate_rescue_same_photo'].includes(m.verification.via) ? 'same_photos' : 'photos'));
  // Tata CLiQ's own sizes; the matched listings' only where its page gave none.
  const own = sizeAvailability(a.inventory?.length ? a.inventory : a.sizes);
  const chartIs = chartState(sc);
  const forAjio = ajioChartOf(cmp), toAdd = forAjio?.route === 'missing';
  const disagree = cmp.competitors?.ajio?.conflicts?.length ?? 0;
  const row = {
    id: a.id, brandKey: normalizeBrand(a.brand ?? ''), brand: a.brand ? [normalizeBrand(a.brand)] : [], brandName: a.brand ?? null,
    category: category ? [category] : [], subCategory: a.categoryPath?.length ? [String(a.categoryPath.at(-1))] : [], gender: genderOf(a) ? [genderOf(a)] : [],
    color: a.color || family ? [family ?? 'other'] : [], size: own ? own.inStock : e.sizes,
    result: resultsOf(cmp.competitors), myntra: [siteResult(cmp.competitors?.myntra)], ajio: [siteResult(cmp.competitors?.ajio)],
    cheapest: lowest.length > 1 ? ['same'] : lowest, position: LABELS.position[e.posture] ? [e.posture] : [],
    chart: toAdd ? [chartIs, 'missing'] : [chartIs], ajioChart: forAjio ? [forAjio.route] : [], stock: [a.inStock === true ? 'in_stock' : a.inStock === false ? 'out_of_stock' : 'unknown'], proof: [...new Set(proofs)],
    baseFlags: [...(disagree ? ['sources_disagree'] : []), ...(chartIs === 'different' ? ['chart_different'] : [])],
    price: a.price ?? null, discount: a.discountPercent ?? null, gap: e.priceGap, gapPercent: e.priceGapPercent,
    readAt: [[a.price, a.priceAt], ...SITES.filter((k) => isProven(cmp.competitors?.[k])).map((k) => [cmp.competitors[k].product.price, cmp.competitors[k].product.priceAt])]
      .filter(([p]) => p != null).map(([, at]) => at ?? cmp.matchedAt ?? null).sort((x, y) => String(x ?? '').localeCompare(String(y ?? '')))[0] ?? null,
    priced: a.price != null || SITES.some((k) => e.competitors[k].price != null), matchedAt: cmp.matchedAt ?? null, text: normalizeText(`${a.brand ?? ''} ${a.title ?? ''} ${a.color ?? ''} ${a.id}`),
    card: {
      id: a.id, brand: a.brand ?? null, title: a.title ?? null, image: a.image ?? null, url: a.url ?? null, color: a.color ?? null,
      category, categoryLabel: category ? CATEGORY_LABELS[category] ?? category : null, gender: genderOf(a),
      mrp: a.mrp ?? null, discountPercent: a.discountPercent ?? null, prices, cheapest: lowest.length > 1 ? 'same' : lowest[0] ?? null,
      gap: e.priceGap, gapPercent: e.priceGapPercent, position: LABELS.position[e.posture] ? e.posture : null, recommendation: e.recommendation,
      result: outcomeOf(cmp.competitors), sites: Object.fromEntries(SITES.map((k) => [k, { result: siteResult(cmp.competitors?.[k]), price: e.competitors[k].price, url: e.competitors[k].url }])),
      chart: chartIs, chartToAdd: toAdd, ajioChart: forAjio ? { route: forAjio.route, source: forAjio.source } : null, stock: a.inStock ?? null, sizesInStock: own?.inStock ?? null, conflicts: disagree, matchedAt: cmp.matchedAt ?? null,
    },
  };
  kept.set(raw, { cmp, learned, guide: chart?.guide ?? null, conflict: Boolean(chart?.conflict), row });
  return row;
}

/** Work the rows out ahead of the first request, without holding up anything else. */
export async function warmRows(comparisons) {
  let n = 0;
  for (const c of comparisons) {
    if (!c?.anchor?.id) continue;
    try { rowOf(c); } catch (err) { console.warn(`[browse] ${c.anchor.id}: ${err.message}`); }
    if (++n % 50 === 0) await new Promise((r) => setImmediate(r));
  }
  return n;
}

const cmpNum = (get, dir) => (x, y) => {
  const a = get(x), b = get(y);
  return a == null ? (b == null ? 0 : 1) : b == null ? -1 : dir * (a - b); // a missing value is last, whichever way
};
const byText = (get) => (x, y) => String(get(x) ?? '\uffff').localeCompare(String(get(y) ?? '\uffff'));
const URGENT = { undercut: 0, parity: 3, winning: 4 };
/** What to look at first: the largest losses, then what waits for a person, then what has no answer. */
const need = (r) => URGENT[r.position[0]] ?? (r.result[0] === 'review' ? 1 : r.result[0] === 'not_checked' ? 2 : 5);
export const SORTS = {
  attention: { label: 'Needs attention first', by: (x, y) => need(x) - need(y) || cmpNum((r) => r.gap, -1)(x, y) },
  gap: { label: 'Biggest price gap', by: cmpNum((r) => r.gap, -1) },
  gap_percent: { label: 'Biggest gap in percent', by: cmpNum((r) => r.gapPercent, -1) },
  lead: { label: 'Tata CLiQ cheapest by most', by: cmpNum((r) => r.gap, 1) },
  price_low: { label: 'Price, low to high', by: cmpNum((r) => r.price, 1) },
  price_high: { label: 'Price, high to low', by: cmpNum((r) => r.price, -1) },
  discount: { label: 'Highest discount', by: cmpNum((r) => r.discount, -1) },
  newest: { label: 'Last compared first', by: (x, y) => String(y.matchedAt ?? '').localeCompare(String(x.matchedAt ?? '')) },
  oldest_price: { label: 'Oldest price first', by: byText((r) => r.readAt ?? '') },
  brand: { label: 'Brand, A to Z', by: (x, y) => byText((r) => r.brandKey || null)(x, y) || byText((r) => r.card.title)(x, y) },
};

/** Repeated keys are taken as they are. One value is a comma-separated list, unless it is itself an option with a comma in its name. */
const many = (v, isOption) => (v == null ? [] : Array.isArray(v) ? v.map(String) : isOption(String(v).trim()) ? [String(v)] : String(v).split(',')).map((x) => x.trim()).filter(Boolean).slice(0, 200);
const number = (v) => { const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };

/** A request's query as filters. Unknown names and values are left out, never an error. */
export function parseBrowse(q = {}, isOption = () => false) {
  const cap = (r) => r[0].toUpperCase() + r.slice(1);
  return {
    q: normalizeText(String(q.q ?? '')).split(' ').filter(Boolean).slice(0, 10),
    groups: Object.fromEntries(GROUPS.map((g) => [g, new Set(many(q[g], (v) => v.includes(',') && isOption(g, v)).map((v) => (g === 'brand' ? normalizeBrand(v) : v)))]).filter(([, s]) => s.size)),
    ranges: Object.fromEntries(Object.keys(RANGES).map((r) => [r, [number(q[`min${cap(r)}`]), number(q[`max${cap(r)}`])]]).filter(([, [lo, hi]]) => lo != null || hi != null)),
    sort: Object.hasOwn(SORTS, q.sort) ? q.sort : 'attention',
    page: Math.max(1, Math.floor(number(q.page) ?? 1)), pageSize: Math.min(200, Math.max(1, Math.floor(number(q.pageSize) ?? 48))),
  };
}

/** One click each. Counted over everything the user may see, whatever is ticked. */
const VIEWS = [
  ['undercut', 'A competitor is cheaper', { position: 'undercut' }], ['review', 'Waiting for review', { result: 'review' }],
  ['not_checked', 'Not checked', { result: 'not_checked' }], ['old_prices', 'Old prices', { flag: 'price_out_of_date' }],
  ['charts_to_add', 'Ajio size chart missing', { ajioChart: 'missing' }], ['charts_differ', 'Size charts differ', { chart: 'different' }], ['disagree', 'Sources disagree', { flag: 'sources_disagree' }],
];

/**
 * @param {object[]} comparisons what this user may see
 * @param {{ id, label, products: Set<string> }[]} batches this user's imports
 */
export function browse(comparisons, query, batches = [], now = Date.now()) {
  const f = parseBrowse(query, (g, v) => { for (const c of comparisons) if ([].concat(rowOf(c)[g] ?? []).includes(v)) return true; return false; });
  const inBatch = new Map();
  for (const b of batches) for (const id of b.products) inBatch.has(id) ? inBatch.get(id).push(b.id) : inBatch.set(id, [b.id]);

  const active = GROUPS.filter((g) => f.groups[g]), ranged = Object.entries(f.ranges);
  const counts = Object.fromEntries(GROUPS.map((g) => [g, new Map()]));
  const ranges = Object.fromEntries(Object.keys(RANGES).map((r) => [r, { min: null, max: null }]));
  const views = Object.fromEntries(VIEWS.map(([k]) => [k, 0]));
  const names = new Map(); // brand -> spelling -> how often
  const found = [];
  let all = 0;

  for (const raw of comparisons) {
    const r = rowOf(raw);
    all++;
    const old = r.priced && (!r.readAt || priceFreshness(1, r.readAt).priceOutdated);
    const days = r.readAt ? (now - Date.parse(r.readAt)) / 86_400_000 : Infinity;
    const now_ = { batch: inBatch.get(r.id) ?? [], priceAge: !r.priced ? [] : [days < 1 ? 'today' : days <= 7 ? 'week' : 'older'], flag: old ? [...r.baseFlags, 'price_out_of_date'] : r.baseFlags };
    const val = (g) => now_[g] ?? r[g];
    for (const [k, , want] of VIEWS) { const [g, v] = Object.entries(want)[0]; if (val(g).includes(v)) views[k]++; }

    if (f.q.length && !f.q.every((t) => r.text.includes(t))) continue;
    let missed = null, misses = 0;
    for (const g of active) {
      const v = val(g), want = f.groups[g];
      if (!(v.length ? v.some((x) => want.has(x)) : want.has(EMPTY[g]?.[0]))) { missed = g; if (++misses > 1) break; }
    }
    if (misses < 2) for (const [name, [lo, hi]] of ranged) {
      const v = r[RANGES[name]];
      if (v == null || (lo != null && v < lo) || (hi != null && v > hi)) { missed = `range:${name}`; if (++misses > 1) break; }
    }
    if (misses > 1) continue;
    // A row that fails one group still counts in that group's own options.
    for (const g of misses ? [missed] : GROUPS) {
      if (g.startsWith('range:')) break;
      const v = val(g), m = counts[g];
      if (!v.length) { if (EMPTY[g]) m.set(EMPTY[g][0], (m.get(EMPTY[g][0]) ?? 0) + 1); } else for (const x of v) m.set(x, (m.get(x) ?? 0) + 1);
      if (g === 'brand' && r.brandName) { const n = names.get(r.brandKey) ?? new Map(); n.set(r.brandName, (n.get(r.brandName) ?? 0) + 1); names.set(r.brandKey, n); }
    }
    for (const name of misses ? (missed.startsWith('range:') ? [missed.slice(6)] : []) : Object.keys(RANGES)) {
      const v = r[RANGES[name]], x = ranges[name];
      if (v != null) { if (x.min == null || v < x.min) x.min = v; if (x.max == null || v > x.max) x.max = v; }
    }
    if (!misses) found.push({ r, old });
  }

  const by = SORTS[f.sort].by;
  found.sort((x, y) => by(x.r, y.r) || String(x.r.id).localeCompare(String(y.r.id)));
  const label = (g, v) => (EMPTY[g]?.[0] === v ? EMPTY[g][1]
    : g === 'brand' ? [...(names.get(v) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? v
    : g === 'batch' ? batches.find((b) => b.id === v)?.label ?? v
    : g === 'myntra' || g === 'ajio' ? LABELS.result[v]
    : LABELS[g]?.[v] ?? (g === 'color' ? v[0].toUpperCase() + v.slice(1) : v));
  const facets = {};
  for (const g of GROUPS) {
    // A ticked option stays on the list at 0, so it can always be unticked.
    for (const v of f.groups[g] ?? []) if (!counts[g].has(v)) counts[g].set(v, 0);
    const known = LABELS[g === 'myntra' || g === 'ajio' ? 'result' : g], fixed = known && !['category', 'gender', 'color'].includes(g) ? Object.keys(known) : null;
    facets[g] = [...counts[g]].map(([value, count]) => ({ value, label: label(g, value), count, selected: Boolean(f.groups[g]?.has(value)) }))
      .sort((x, y) => (g === 'size' ? compareSizes(x.value, y.value) : fixed ? (fixed.indexOf(x.value) + 1 || 99) - (fixed.indexOf(y.value) + 1 || 99) : (x.value === EMPTY[g]?.[0]) - (y.value === EMPTY[g]?.[0]) || y.count - x.count || x.label.localeCompare(y.label)));
  }
  const total = found.length, start = (f.page - 1) * f.pageSize;
  return {
    total, all, page: f.page, pageSize: f.pageSize, totalPages: Math.ceil(total / f.pageSize) || 1,
    sort: f.sort, sorts: Object.entries(SORTS).map(([value, s]) => ({ value, label: s.label })),
    items: found.slice(start, start + f.pageSize).map(({ r, old }) => ({ ...r.card, priceReadAt: r.readAt, priceOutdated: old })),
    facets, ranges, views: VIEWS.map(([value, text, filter]) => ({ value, label: text, count: views[value], filter })),
  };
}
