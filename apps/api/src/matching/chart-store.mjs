/**
 * Size charts people brought in by hand, and the one place that decides which
 * charts a comparison shows.
 *
 * Ajio prints its chart on the product page only, and that page does not
 * answer the engine. A person opens it, copies the chart and pastes it here.
 *
 * WHICH PRODUCTS ONE CHART SERVES
 *   1. The listing it was copied from, always.
 *   2. Other listings of the same brand, gender, category AND fit: brands
 *      publish a chart per fit, so a slim shirt's chart is not a relaxed one's.
 *   3. Nothing else, and not even (2) once two charts under one such key
 *      disagree. The shared chart is then in doubt, so each serves its own
 *      listing until a person removes the wrong one.
 *
 * A chart used through (2) is always labelled as such, with its source page.
 *
 * One JSON file under CACHE_DIR, like the reviewer verdicts: people typed
 * these in, and they must not expire with a cache.
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDurable, keepAside } from '../lib/durable.mjs';
import { detectFit, detectGarment, detectGender, normalizeBrand, stripBrand } from '../lib/normalize.mjs';
import { decisionOn } from './decisions.mjs';
import { listingKey } from './verdicts.mjs';
import { compareSizeCharts, sizeChartText } from './sizechart.mjs';
import { isProven, needsReview, notChecked } from './proof.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'size-charts.json');

const charts = new Map();    // id -> chart
const byListing = new Map(); // `${platform}|${listing}` -> { charts, conflict }
const byKey = new Map();     // `${platform}|${key}` -> { charts, conflict }

function reindex() {
  byListing.clear(); byKey.clear();
  const put = (map, k, c) => { if (!map.has(k)) map.set(k, { charts: [], conflict: false }); map.get(k).charts.push(c); };
  for (const c of charts.values()) {
    put(byListing, `${c.platform}|${c.listing}`, c);
    put(byKey, `${c.platform}|${c.key}`, c);
  }
  // The chart on the shop's page leads, then the brand's file.
  for (const g of byListing.values()) g.charts.sort((a, b) => (a.via === 'brand_file') - (b.via === 'brand_file'));
  for (const g of [...byKey.values(), ...byListing.values()]) g.conflict = g.charts.some((c, i) => g.charts.slice(i + 1).some((o) => disagree(c.guide, o.guide)));
}

/** Two charts for one key disagree when any shared measurement of any shared size differs. */
function disagree(a, b) {
  const s = compareSizeCharts({ tatacliq: { guide: a }, myntra: { guide: b } })?.summary;
  // Sharing nothing is doubt too: a letter-size chart and a waist-size chart
  // are not one chart.
  return !s || Boolean(s.major || s.minor) || !s.comparedCells;
}

try {
  if (existsSync(FILE)) for (const c of JSON.parse(readFileSync(FILE, 'utf8'))) charts.set(c.id, c);
  reindex();
} catch (err) {
  console.warn('[size-charts] could not read', FILE, err.message, '| kept at', keepAside(FILE));
}

let writing = Promise.resolve();
let writeError = null;
function flush() {
  writing = writing.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeDurable(FILE, JSON.stringify([...charts.values()], null, 1));
    writeError = null;
  }).catch((err) => { writeError = err; console.warn('[size-charts] write failed:', err.message); });
  return writing;
}

/** { platform, listing, url } of a product page address, or null. The host is checked, not searched for. */
export function listingOf(raw) {
  let u;
  try { u = new URL(String(raw ?? '').trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !/^(?:[a-z0-9-]+\.)*ajio\.com$/i.test(u.hostname)) return null;
  const code = u.pathname.match(/\/p\/([A-Za-z0-9_-]+)\/?$/)?.[1];
  return code ? { platform: 'ajio', listing: code.toLowerCase(), url: `https://www.ajio.com${u.pathname}` } : null;
}

/** Products made in one size: no shop prints a chart for them, so none is asked for. */
const ONE_SIZE = new Set(['watch', 'bag', 'saree']);
export const isOneSize = (product, like) => ONE_SIZE.has(like?.garment || detectGarment(stripBrand(product?.title || '', product?.brand || ''), product?.articleType));

/** What a chart depends on, read off a listing. `like` fills in what an older saved listing did not record. */
export function chartKeyOf(product, like = null) {
  const brand = normalizeBrand(product?.brand || like?.brand || '');
  const title = stripBrand(product?.title || '', product?.brand || '');
  const gender = product?.gender || detectGender(product?.title || '') || like?.gender || null;
  const category = detectGarment(title, product?.articleType) || like?.garment || null;
  const fit = detectFit(title) || null;
  if (!brand || !category) return null;
  return { key: [brand, gender ?? '-', category, fit ?? '-'].join('|'), brand: product?.brand || like?.brand, gender, category, fit };
}

/** The chart a group stands for: its first, or the one a person picked where they disagree. null while nobody has. */
const settled = (g) => (g.conflict ? g.charts.find((c) => c.id === decisionOn(`pick|${c.platform}|${c.key}`)?.answer) ?? null : g.charts[0]);

/** The pasted chart for a listing, or null. { guide, source } or { conflict: true }. */
export function pastedChartFor(platform, product, like = null) {
  if (!product || !charts.size) return null;
  const as = (c, shared) => ({ guide: c.guide, source: { via: c.via ?? 'pasted', shared, url: c.url, addedBy: c.addedBy, at: c.at, id: c.id } });
  const own = byListing.get(`${platform}|${listingKey(platform, product)}`);
  if (own) { const c = settled(own); return c ? as(c, false) : { conflict: true }; }
  const k = chartKeyOf(product, like);
  const group = k && byKey.get(`${platform}|${k.key}`);
  if (!group) return null;
  const c = settled(group);
  return c ? as(c, true) : { conflict: true };
}

/** Stock changes daily and the chart's page may have been read weeks ago: take it from the listing. */
function withStock(guide, product) {
  if (!guide?.table?.length || !product?.inventory?.length) return guide;
  const norm = (s) => String(s ?? '').toUpperCase().replace(/\s+/g, '');
  const live = new Map(product.inventory.map((i) => [norm(i.size), i.available]));
  return { ...guide, table: guide.table.map((r) => (live.has(norm(r.size)) ? { ...r, available: live.get(norm(r.size)) } : r)) };
}

/**
 * The size-chart comparison of a saved comparison, from saved data only. Worked
 * out when it is read, so a chart pasted today shows on yesterday's match.
 * Only a proven pair takes part: measuring the product against a look-alike
 * would report differences that mean nothing.
 */
export function sizeChartOf(cmp) {
  const a = cmp?.anchor;
  if (!a) return null;
  const input = { tatacliq: { guide: a.sizeGuide ?? null, reason: a.sizeGuideReason ?? (a.detailAvailable === false ? 'page_unavailable' : 'not_published') } };
  for (const platform of ['myntra', 'ajio']) {
    const m = cmp.competitors?.[platform];
    if (!m) continue;
    if (m.status !== 'matched') { input[platform] = { guide: null, reason: notChecked(m) ? 'not_checked' : m.status || 'no_match' }; continue; }
    if (needsReview(m)) { input[platform] = { guide: null, reason: 'pending_review' }; continue; }
    if (m.product?.sizeGuide?.table?.length) { input[platform] = { guide: withStock(m.product.sizeGuide, m.product) }; continue; }
    if (isOneSize(m.product, a)) { input[platform] = { guide: null, reason: 'one_size' }; continue; }
    const pasted = pastedChartFor(platform, m.product, a);
    input[platform] = pasted?.guide ? pasted
      : { guide: m.product?.sizeGuide ?? null, reason: pasted?.conflict ? 'charts_conflict' : platform === 'ajio' ? 'needs_chart' : m.detailAvailable === false ? 'page_unavailable' : 'not_published' };
  }
  return compareSizeCharts(input);
}

/** Who saw a chart, for lists: never the measurements. */
export const publicChart = (c) => ({
  id: c.id, via: c.via ?? 'pasted', platform: c.platform, url: c.url, brand: c.brand, gender: c.gender, category: c.category, fit: c.fit,
  addedBy: c.addedBy, at: c.at, unit: c.unit, basis: c.basis, sizes: c.guide.table.map((r) => r.size),
  conflict: Boolean(byKey.get(`${c.platform}|${c.key}`)?.conflict),
});
export const listCharts = (platform = null) => [...charts.values()].filter((c) => !platform || c.platform === platform)
  .sort((a, b) => String(b.at).localeCompare(String(a.at))).map(publicChart);
export const getChartById = (id) => charts.get(id) ?? null;

/**
 * Save charts, each for the listing it belongs to. One listing has at most one
 * pasted chart and one from the brand's file; a newer one of the same kind
 * takes its place. `via` is 'pasted' or 'brand_file'.
 */
export async function saveCharts(items, { via = 'pasted', addedBy = null, fileId = null } = {}) {
  const before = new Map(charts), at = new Date().toISOString(), ids = [];
  for (const { where: { platform, listing, url }, about, read } of items) {
    const id = createHash('sha256').update(`${platform}|${listing}${via === 'pasted' ? '' : `|${via}`}`).digest('hex').slice(0, 16);
    charts.set(id, { id, via, platform, listing, url, ...about, unit: read.unit, basis: read.basis, guide: read.guide, addedBy, at, ...(fileId && { fileId }) });
    ids.push(id);
  }
  reindex();
  await flush();
  if (writeError) {
    charts.clear();
    for (const [k, v] of before) charts.set(k, v);
    reindex();
    throw writeError;
  }
  return ids.map((id) => publicChart(charts.get(id)));
}
export const saveChart = async (where, about, read, addedBy) => (await saveCharts([{ where, about, read }], { addedBy }))[0];

/** The brand-file chart a listing already has, to say what a new file would change. */
export const brandChartOf = (listing) => [...(byListing.get(`ajio|${listing}`)?.charts ?? [])].find((c) => c.via === 'brand_file') ?? null;
export const chartsDiffer = (a, b) => disagree(a, b);

export async function removeChart(id) {
  if (!charts.delete(id)) return false;
  reindex();
  await flush();
  return true;
}
export async function removeChartsOfFile(fileId) {
  let n = 0;
  for (const c of [...charts.values()]) if (c.fileId === fileId) { charts.delete(c.id); n++; }
  if (n) { reindex(); await flush(); }
  return n;
}

/**
 * The charts worth pasting next: one entry per brand, gender, category and
 * fit, with how many saved products it would complete, most first. Products
 * whose chart comes from elsewhere (`stillMissing` false) are left out.
 */
export function missingCharts(comparisons, { platform = 'ajio', limit = 50, stillMissing = () => true } = {}) {
  const groups = new Map();
  let products = 0;
  for (const cmp of comparisons) {
    const a = cmp?.anchor, m = cmp?.competitors?.[platform];
    if (!a || !isProven(m) || m.product?.sizeGuide?.table?.length || isOneSize(m.product, a)) continue;
    const have = pastedChartFor(platform, m.product, a);
    if (have?.guide || !stillMissing(cmp)) continue;
    const where = platform === 'ajio' ? listingOf(m.product?.url) : null;
    if (!where) continue;
    products++;
    // In a group whose charts disagree every listing needs its own.
    const k = chartKeyOf(m.product, a);
    const key = have?.conflict || !k ? `listing|${where.listing}` : k.key;
    if (decisionOn(`chart|${key}`)) { products--; continue; } // a person said none is needed
    const g = groups.get(key) || groups.set(key, { key, brand: k?.brand ?? m.product.brand ?? null, gender: k?.gender ?? null, category: k?.category ?? null, fit: k?.fit ?? null, products: 0,
      example: { cliqId: a.id, title: m.product.title ?? null, url: where.url, image: m.product.image ?? null } }).get(key);
    g.products++;
  }
  const items = [...groups.values()].sort((x, y) => y.products - x.products || String(x.brand).localeCompare(String(y.brand)));
  const conflicts = chartConflicts(platform);
  return { platform, total: items.length, products, items: items.slice(0, limit), conflicts };
}

/** Groups whose saved charts disagree, with the charts to choose from. */
export function chartConflicts(platform = 'ajio') {
  return [...byKey.entries()].filter(([k, g]) => g.conflict && !settled(g) && k.startsWith(`${platform}|`))
    .map(([k, g]) => ({ key: k.slice(platform.length + 1), brand: g.charts[0].brand, gender: g.charts[0].gender, category: g.charts[0].category, fit: g.charts[0].fit, charts: g.charts.map(publicChart) }));
}

export { sizeChartText };
