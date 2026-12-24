/**
 * What is being looked at: words, ticked options, ranges and an order.
 *
 * It lives in the page address and nowhere else, so a filtered list can be
 * bookmarked, sent to a colleague, and undone with the browser's Back button.
 */
import type { BrowseItem, BrowseOption, BrowsePage, ExportFilters, ProductListItem } from './types';
import { inr } from './format';

export type RangeName = 'price' | 'gap' | 'gapPercent' | 'discount';
export interface Look {
  /** 'all' lists the whole catalogue, compared or not. */
  scope: 'compared' | 'all';
  q: string;
  picks: Record<string, string[]>;
  ranges: Partial<Record<RangeName, [number | null, number | null]>>;
  sort: string;
}
export interface GroupInfo { key: string; label: string; look?: 'rows' | 'chips' | 'swatches'; open?: boolean; search?: string }

/**
 * The filters in reading order. Price position is first because it is the
 * question the tool exists to answer; what a product is comes next, because
 * that is how people split a catalogue; how it was checked comes last.
 */
export const SECTIONS: { title: string; groups: (GroupInfo | { range: RangeName; label: string; open?: boolean })[] }[] = [
  { title: 'Price', groups: [
    { key: 'position', label: 'Price position', open: true }, { range: 'gap', label: 'Price gap', open: true },
    { key: 'cheapest', label: 'Lowest price is at' }, { range: 'price', label: 'Tata CLiQ price' }, { range: 'discount', label: 'Discount' },
    { key: 'priceAge', label: 'Prices last read' }] },
  { title: 'Product', groups: [
    { key: 'category', label: 'Category', open: true, search: 'Find a category' }, { key: 'subCategory', label: 'Type', search: 'Find a type' },
    { key: 'brand', label: 'Brand', open: true, search: 'Find a brand' }, { key: 'gender', label: 'Gender' },
    { key: 'color', label: 'Colour', look: 'swatches' }, { key: 'size', label: 'Size in stock', look: 'chips' }, { key: 'stock', label: 'Stock on Tata CLiQ' }] },
  { title: 'Checks', groups: [
    { key: 'result', label: 'Match' }, { key: 'myntra', label: 'Match on Myntra' }, { key: 'ajio', label: 'Match on Ajio' }, { key: 'proof', label: 'Proof of match' },
    { key: 'chart', label: 'Size chart' }, { key: 'ajioChart', label: 'Ajio size chart' }, { key: 'flag', label: 'Needs a look' }, { key: 'batch', label: 'Import', search: 'Find a file' }] },
];
export const GROUPS: GroupInfo[] = SECTIONS.flatMap((s) => s.groups.filter((g): g is GroupInfo => 'key' in g));
const NAMES: RangeName[] = ['price', 'gap', 'gapPercent', 'discount'];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Words this screen uses in place of the server's, so one thing has one name on every screen. */
const WORDS: Record<string, Record<string, string>> = {
  position: { undercut: 'Cheaper elsewhere', parity: 'Same price', winning: 'Lowest on Tata CLiQ' },
  result: { no_match: 'No match found' }, myntra: { no_match: 'No match found' }, ajio: { no_match: 'No match found' },
  chart: { same: 'Charts agree', slightly_different: 'Slightly different', different: 'Charts differ', missing: 'Ajio chart to add' },
  ajioChart: { own: 'From Ajio', same_product: 'From the same product on Myntra', brand: 'From the brand’s Myntra listings', missing: 'Still missing' },
};
export const optionLabel = (group: string, o: Pick<BrowseOption, 'value' | 'label'>) => WORDS[group]?.[o.value] ?? cap(o.label);

/** The one-tap views: short names, and the order that suits each. */
export const VIEW: Record<string, { label: string; sort?: string }> = {
  undercut: { label: 'Cheaper elsewhere', sort: 'gap' }, review: { label: 'To review' }, not_checked: { label: 'Not checked' },
  old_prices: { label: 'Out-of-date prices', sort: 'oldest_price' }, charts_to_add: { label: 'Charts to add' },
  charts_differ: { label: 'Charts differ' }, disagree: { label: 'Sources disagree' },
};
export const SORT_WORDS: Record<string, string> = { lead: 'Biggest Tata CLiQ lead', gap_percent: 'Biggest gap, percent' };
/** The whole catalogue has no comparison to sort by. */
export const CATALOGUE_SORTS = [{ value: 'relevance', label: 'Catalogue order' }, { value: 'price_asc', label: 'Price, low to high' }, { value: 'price_desc', label: 'Price, high to low' }, { value: 'discount', label: 'Highest discount' }, { value: 'rating', label: 'Highest rated' }];

export const EVERYTHING: Look = { scope: 'compared', q: '', picks: {}, ranges: {}, sort: '' };

export function readLook(p: URLSearchParams): Look {
  const picks: Look['picks'] = {}, ranges: Look['ranges'] = {};
  for (const { key } of GROUPS) { const v = p.getAll(key).filter(Boolean); if (v.length) picks[key] = [...new Set(v)]; }
  const n = (k: string) => { const v = p.get(k); return v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v); };
  for (const r of NAMES) { const lo = n(`min${cap(r)}`), hi = n(`max${cap(r)}`); if (lo != null || hi != null) ranges[r] = [lo, hi]; }
  return { scope: p.get('show') === 'all' ? 'all' : 'compared', q: p.get('q') ?? '', picks, ranges, sort: p.get('sort') ?? '' };
}

export function writeLook(l: Look): string {
  const p = new URLSearchParams();
  if (l.scope === 'all') p.set('show', 'all');
  if (l.q) p.set('q', l.q);
  for (const { key } of GROUPS) for (const v of l.picks[key] ?? []) p.append(key, v);
  for (const r of NAMES) { const [lo, hi] = l.ranges[r] ?? [null, null]; if (lo != null) p.set(`min${cap(r)}`, String(lo)); if (hi != null) p.set(`max${cap(r)}`, String(hi)); }
  if (l.sort) p.set('sort', l.sort);
  return p.toString();
}

export function toggle(l: Look, group: string, value: string): Look {
  const now = l.picks[group] ?? [], next = now.includes(value) ? now.filter((v) => v !== value) : [...now, value];
  const picks = { ...l.picks, [group]: next };
  if (!next.length) delete picks[group];
  return { ...l, picks };
}
export function setRange(l: Look, name: RangeName, lo: number | null, hi: number | null): Look {
  const ranges = { ...l.ranges, [name]: [lo, hi] as [number | null, number | null] };
  if (lo == null && hi == null) delete ranges[name];
  return { ...l, ranges };
}
export const filterCount = (l: Look) => Object.values(l.picks).reduce((n, v) => n + v.length, 0) + Object.keys(l.ranges).length;
/** Nothing chosen and nothing typed: the opening screen. */
export const isEverything = (l: Look) => !l.q && !filterCount(l) && l.scope === 'compared';

/** Which one-tap view, if any, this is exactly. */
export function viewOf(l: Look, views: BrowsePage['views']): string | null {
  if (l.scope === 'all') return 'all';
  if (l.q || Object.keys(l.ranges).length) return null;
  const picked = Object.entries(l.picks).flatMap(([k, v]) => v.map((x) => `${k}=${x}`)).sort().join('&');
  return picked ? views.find((v) => Object.entries(v.filter).map(([k, x]) => `${k}=${x}`).sort().join('&') === picked)?.value ?? null : '';
}

const amount: Record<RangeName, (n: number) => string> = { price: inr, gap: inr, gapPercent: (n) => `${n}%`, discount: (n) => `${n}%` };
export function rangeText(name: RangeName, [lo, hi]: [number | null, number | null]): string {
  const f = amount[name], what = { price: '', gap: ' gap', gapPercent: ' gap', discount: ' off' }[name];
  return lo != null && hi != null ? `${f(lo)} to ${f(hi)}${what}` : lo != null ? `${f(lo)} or more${what}` : `Up to ${f(hi!)}${what}`;
}

/** Everything applied, each with how to take it off again. */
export function chipsOf(l: Look, facets: BrowsePage['facets'] | undefined) {
  return [
    ...(l.q ? [{ key: 'q', label: `“${l.q}”`, without: { ...l, q: '' } }] : []),
    ...GROUPS.flatMap(({ key, label }) => (l.picks[key] ?? []).map((v) => {
      const o = facets?.[key]?.find((x) => x.value === v), text = o ? optionLabel(key, o) : v;
      return { key: `${key}=${v}`, label: key === 'size' ? `Size ${text}` : key === 'myntra' || key === 'ajio' ? `${label.slice(9)}: ${text.toLowerCase()}` : text, without: toggle(l, key, v) };
    })),
    ...NAMES.flatMap((r) => (l.ranges[r] ? [{ key: r, label: rangeText(r, l.ranges[r]!), without: setRange(l, r, null, null) }] : [])),
  ];
}

/** A row of the list as the card and row parts read it. */
export const asProduct = (i: BrowseItem): ProductListItem => {
  const shops = (['tatacliq', 'myntra', 'ajio'] as const).filter((s) => i.prices[s] != null);
  const prices = Object.fromEntries(shops.map((s) => [s, i.prices[s]!]));
  const low = shops.length ? shops.reduce((a, b) => (prices[b] < prices[a] ? b : a)) : null;
  return {
    id: i.id, brand: i.brand ?? '', title: i.title ?? '', color: i.color, mrp: i.mrp, price: i.prices.tatacliq ?? null, currency: 'INR', discountPercent: i.discountPercent,
    rating: null, ratingCount: null, image: i.image, url: i.url,
    comparison: { matchedCount: shops.filter((s) => s !== 'tatacliq').length, outcome: i.result, pricesOutdated: i.priceOutdated ? ['tatacliq'] : [], prices, cheapest: low && { platform: low, price: prices[low] }, matchedAt: i.matchedAt ?? '' },
  };
};

/** What the export window can carry over, so a list is filtered once and not twice, and how many filters it cannot. */
export function asExport(l: Look, facets?: BrowsePage['facets']): { start: Partial<ExportFilters>; left: number } {
  const { category = [], gender = [], brand = [], position = [], ...rest } = l.picks;
  const one = position.length === 1;
  return {
    start: {
      q: l.q, categories: category, genders: gender, brands: brand.map((v) => facets?.brand?.find((o) => o.value === v)?.label ?? v),
      position: one ? (position[0] as ExportFilters['position']) : 'all', minPrice: l.ranges.price?.[0] ?? null, maxPrice: l.ranges.price?.[1] ?? null,
    },
    left: filterCount({ ...l, picks: one ? rest : { ...rest, ...(position.length && { position }) }, ranges: Object.fromEntries(Object.entries(l.ranges).filter(([k]) => k !== 'price')) }),
  };
}

// ── Saved views ────────────────────────────────────────────────
export interface SavedView { name: string; query: string }
const KEY = 'pl-views';
export function savedViews(user: string): SavedView[] { try { return JSON.parse(localStorage.getItem(`${KEY}-${user}`) ?? '[]'); } catch { return []; } }
export function keepViews(user: string, views: SavedView[]) { try { localStorage.setItem(`${KEY}-${user}`, JSON.stringify(views)); } catch { /* storage is off in private windows */ } }
