/**
 * In-memory catalog + comparison store.
 *
 * Loads the ingested Tata CLiQ catalog and any precomputed comparisons from
 * apps/api/data, builds fast lookup indexes, and caches live match results.
 * Kept deliberately simple and dependency-free (Redis can back this later).
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { normalizeText } from './lib/normalize.mjs';
import { buildIdf } from './lib/semantic.mjs';
import { persistence, isFresh, ageHours, fingerprint } from './cache/persistence.mjs';
import { toExportRow, compareSizes } from './export/rows.mjs';
import { config } from './config.mjs';
import { inScope, scoped } from './auth/scope.mjs';
import { isProven, outcomeOf } from './matching/proof.mjs';
import { priceFreshness } from './lib/freshness.mjs';
import { withSupplied } from './matching/supplied.mjs';
import { learnChart } from './matching/brand-charts.mjs';

/** The shops whose price in this comparison was read too long ago to be called today's. */
const outdatedPrices = (cmp) => [
  ...(priceFreshness(cmp?.anchor?.price, cmp?.anchor?.priceAt, cmp?.matchedAt).priceOutdated ? ['tatacliq'] : []),
  ...Object.entries(cmp?.competitors || {}).filter(([, m]) => isProven(m) && priceFreshness(m.product?.price, m.product?.priceAt, cmp.matchedAt).priceOutdated).map(([p]) => p),
];

const __dirname = dirname(fileURLToPath(import.meta.url));
// CATALOG_DIR swaps the catalog + shipped comparisons for another folder (a demo
// set, a test corpus) without touching the real data/.
const DATA = process.env.CATALOG_DIR || resolve(__dirname, '..', 'data');

class Store {
  constructor() {
    this.products = [];
    this.byId = new Map();
    this.comparisons = new Map(); // id -> comparison result
    this.recent = new Map(); // id -> searchedAt ISO (lookups + imports, TTL-bounded)
    this.brands = new Map(); // brand -> count
    this.loadedAt = null;
  }

  async load() {
    const catalogPath = resolve(DATA, 'tatacliq.products.json');
    if (!existsSync(catalogPath)) {
      console.warn('[store] no catalog found — run `npm run ingest` first');
    } else {
      const { products } = JSON.parse(await readFile(catalogPath, 'utf8'));
      this.products = products;
      for (const p of products) {
        this.byId.set(p.id, p);
        p._search = normalizeText(`${p.brand} ${p.title} ${p.color || ''}`);
        this.brands.set(p.brand, (this.brands.get(p.brand) || 0) + 1);
      }
      // Train the semantic IDF model on the anchor catalog so corpus-common
      // words ("men", "cotton", "fit") stop dominating title similarity.
      buildIdf(products.map((p) => `${p.brand} ${p.title}`));
    }

    /**
     * The batch-matcher's snapshot, gated on the same fingerprint as the live
     * cache.
     *
     * Without this check the fingerprint protects only Redis and the file
     * cache, and a `npm run match` artifact from an older engine gets
     * past it into memory — serving verdicts the current matcher would never
     * reach, which is exactly what the fingerprint exists to prevent. A snapshot
     * with no fingerprint at all predates the field, so it is stale by
     * definition.
     */
    const cmpPath = resolve(DATA, 'comparisons.json');
    if (existsSync(cmpPath)) {
      const snapshot = JSON.parse(await readFile(cmpPath, 'utf8'));
      if (snapshot.fingerprint === fingerprint()) {
        for (const r of snapshot.results || []) this.comparisons.set(r.anchor.id, r);
      } else {
        console.warn(
          `[store] ignoring comparisons.json — built by ${snapshot.fingerprint || 'an older engine'}, ` +
            `current is ${fingerprint()}. Re-run \`npm run match\` to refresh it.`,
        );
      }
    }

    // Replay comparisons saved by earlier runs. They win over the shipped
    // comparisons.json snapshot, which is a build-time artifact and therefore
    // always the older of the two.
    await persistence.init();
    let replayed = 0;
    for (const cmp of await persistence.hydrate()) {
      this.comparisons.set(cmp.anchor.id, cmp);
      // A pasted-URL product is not in the catalog; re-register it so its saved
      // report stays reachable by id after a restart.
      if (!this.byId.has(cmp.anchor.id)) this.addTransient({ ...cmp.anchor });
      replayed++;
    }

    // Recent link lookups outlive a restart too: the strip is a way back to
    // what you were just working on, and losing it on every redeploy would make
    // it useless exactly when it matters.
    for (const [id, searchedAt] of await persistence.recentIds()) this.recent.set(id, searchedAt);

    for (const cmp of this.comparisons.values()) learnChart(cmp);
    this.loadedAt = new Date().toISOString();
    console.log(
      `[store] loaded ${this.products.length} products, ${this.comparisons.size} comparisons ` +
        `(${replayed} replayed from cache), ${this.brands.size} brands, ` +
        `${this.recent.size} recent searches`,
    );
  }

  // ── Row-level security ───────────────────────────────────────────
  // Every read below goes through these: a product outside the signed-in
  // user's brands/categories is absent from lists and "not found" by id
  // (auth/scope.mjs). Background work runs as the system and sees everything.
  _visibleProducts() {
    return scoped() ? this.products.filter(inScope) : this.products;
  }

  _visibleComparisons() {
    const all = [...this.comparisons.values()].filter((c) => c?.anchor?.id).map(withSupplied);
    return scoped() ? all.filter((c) => inScope(c.anchor)) : all;
  }

  visibleComparisons() { return this._visibleComparisons(); }
  /** The same as saved, without the supplied files worked in (browse.mjs does that itself, and keeps the result). */
  savedComparisons() {
    const all = [...this.comparisons.values()].filter((c) => c?.anchor?.id);
    return scoped() ? all.filter((c) => inScope(c.anchor)) : all;
  }

  /** Brand facet counts over what the current user may see. */
  visibleBrands() {
    if (!scoped()) return this.brands;
    const m = new Map();
    for (const p of this._visibleProducts()) m.set(p.brand, (m.get(p.brand) || 0) + 1);
    return m;
  }

  get(id) {
    const p = this.byId.get(id);
    return p && inScope(p) ? p : null;
  }

  /**
   * Register a product resolved on demand (e.g. from a pasted CLIQ link) so the
   * normal product/report routes can serve it.
   *
   * Deliberately NOT pushed into `this.products`: ad-hoc lookups must not
   * inflate catalog size, brand facets, pagination or the dashboard KPIs. It is
   * reachable by id only, which is all the report needs.
   */
  addTransient(product) {
    if (!product?.id) return null;
    const existing = this.byId.get(product.id);
    if (existing) return existing;
    product._search = normalizeText(`${product.brand} ${product.title} ${product.color || ''}`);
    product._transient = true;
    this.byId.set(product.id, product);
    persistence.saveAnchor(product).catch(() => {});
    return product;
  }

  /**
   * Resolve a product by id, falling back to a durably-saved ad-hoc anchor.
   * Covers the case where a shared /report/<id> link is opened in a process
   * that never saw the original paste.
   */
  async resolve(id) {
    const p = await this._resolveAny(id);
    return p && inScope(p) ? p : null;
  }

  async _resolveAny(id) {
    const hit = this.byId.get(id);
    if (hit) return hit;
    const saved = await persistence.loadAnchor(id);
    return saved ? this.addTransient(saved) : null;
  }

  getComparison(id) {
    const c = this.comparisons.get(id);
    return c && inScope(c.anchor) ? c : null;
  }

  /**
   * A saved comparison, but only while it is still within the TTL — past that
   * its prices are history, not a quote. Falls through to the durable cache so
   * an entry evicted from memory is still a hit.
   */
  async getFreshComparison(id) {
    const local = this.comparisons.get(id);
    if (local) return this._replayable(local) && inScope(local.anchor) ? local : null;
    const saved = await persistence.load(id);
    if (!saved) return null;
    this.comparisons.set(id, saved); // warm memory for the catalog grid
    return this._replayable(saved) && inScope(saved.anchor) ? saved : null;
  }

  /**
   * A comparison is replayable when it is within TTL — UNLESS it recorded a
   * transient failure (blocked / error). Those describe a bad network moment,
   * not the product: a comparison saved while Ajio rate-limited a burst would
   * otherwise show "blocked" for seven days after one bad minute. Negative
   * results get a 10-minute replay window, then a fresh attempt.
   */
  _replayable(cmp) {
    if (!isFresh(cmp)) return false;
    // Past the price window a re-match is cheap (registry / no-ditto memory)
    // and a stale price is a wrong answer for a pricing tool.
    const priceAge = ageHours(cmp);
    if (priceAge == null || priceAge >= config.priceRefreshHours) return false;
    const transientFailure = Object.values(cmp.competitors || {}).some(
      (m) => m?.status === 'blocked' || m?.status === 'error' || (m?.searchIncomplete && m.status !== 'matched'),
    );
    if (!transientFailure) return true;
    const age = ageHours(cmp);
    return age != null && age < 10 / 60;
  }

  setComparison(id, cmp) {
    this.comparisons.set(id, cmp);
    learnChart(cmp);
    this._takePrice(id, cmp?.anchor);
    // Write-through, non-blocking: persisting is an optimisation for the *next*
    // request and must never delay or fail this one.
    persistence.save(id, cmp).catch((err) => console.warn('[store] persist failed:', err.message));
  }

  /** A comparison read CLIQ's price just now: the stored product carries it from here on. */
  _takePrice(id, read) {
    const p = this.byId.get(id);
    if (!p || !read?.priceAt || !(Date.parse(read.priceAt) > (Date.parse(p.priceAt ?? '') || 0))) return;
    Object.assign(p, { price: read.price, mrp: read.mrp, discountPercent: read.discountPercent, priceAt: read.priceAt });
    if (p._transient) persistence.saveAnchor(p).catch(() => {});
  }

  query({ q = '', brand = '', page = 1, pageSize = 24, sort = 'relevance', comparedOnly = false } = {}) {
    const nq = normalizeText(q);
    const terms = nq ? nq.split(' ').filter(Boolean) : [];
    let rows = this._visibleProducts();

    if (brand) rows = rows.filter((p) => p.brand === brand);
    if (terms.length) rows = rows.filter((p) => terms.every((t) => p._search.includes(t)));
    if (comparedOnly) rows = rows.filter((p) => this.comparisons.has(p.id));

    rows = rows.slice();
    if (sort === 'price_asc') rows.sort((a, b) => (a.price ?? 1e12) - (b.price ?? 1e12));
    else if (sort === 'price_desc') rows.sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
    else if (sort === 'discount') rows.sort((a, b) => (b.discountPercent ?? 0) - (a.discountPercent ?? 0));
    else if (sort === 'rating') rows.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));

    const total = rows.length;
    const start = (page - 1) * pageSize;
    const items = rows.slice(start, start + pageSize).map((p) => this.withSummary(p));
    return { total, page, pageSize, totalPages: Math.ceil(total / pageSize), items };
  }

  withSummary(p) {
    const cmp = withSupplied(this.comparisons.get(p.id));
    return {
      id: p.id, brand: p.brand, title: p.title, color: p.color,
      mrp: p.mrp, price: p.price, currency: p.currency,
      discountPercent: p.discountPercent, rating: p.rating, ratingCount: p.ratingCount,
      ...priceFreshness(p.price, p.priceAt, cmp?.matchedAt),
      image: p.image, url: p.url, category: p.category,
      comparison: cmp
        ? {
            matchedCount: cmp.summary.matchedCount,
            reviewCount: cmp.summary.reviewCount ?? 0,
            outcome: outcomeOf(cmp.competitors),
            pricesOutdated: outdatedPrices(cmp),
            conflicts: cmp.competitors?.ajio?.conflicts?.length ?? 0,
            prices: cmp.summary.prices,
            cheapest: cmp.summary.cheapest,
            matchedAt: cmp.matchedAt,
          }
        : null,
    };
  }

  // ── Recent searches ──────────────────────────────────────────────
  /**
   * Record that a product was looked up by link, pinning it to the top of the
   * catalog for the next `recentTtlHours`.
   *
   * Re-searching an id refreshes its timestamp rather than adding a second
   * entry, so the strip stays a list of distinct products in last-seen order.
   * Persisted write-through and non-blocking: the paste must not wait on, or
   * fail because of, the cache.
   */
  markRecent(id, searchedAt = new Date().toISOString()) {
    // RECENT_TTL_HOURS=0 turns the feature off; recording anything would write
    // a key Redis rejects (EX 0) for a strip that renders empty regardless.
    if (!id || config.recentTtlHours <= 0) return null;
    this.recent.delete(id); // re-insert so Map iteration order stays last-seen
    this.recent.set(id, searchedAt);
    persistence.saveRecent(id, searchedAt).catch(() => {});
    return searchedAt;
  }

  /**
   * Products looked up by link inside the TTL, most recent first.
   *
   * Expired entries are dropped on read rather than swept: the list is short,
   * it is read on every dashboard load, and a timer that has to keep running
   * for correctness is a worse guarantee than a comparison against the clock.
   *
   * An id that no longer resolves (its ad-hoc anchor expired out of the cache)
   * is forgotten instead of rendered as a broken card.
   */
  async recentSearches({ limit = config.recentLimit } = {}) {
    const cutoff = Date.now() - config.recentTtlHours * 3600_000;
    const items = [];

    // Sorted explicitly rather than trusting Map insertion order: entries
    // rehydrated from Redis arrive in SCAN order, which is not chronological.
    const entries = [...this.recent.entries()].sort(
      (a, b) => new Date(b[1]).getTime() - new Date(a[1]).getTime(),
    );

    for (const [id, searchedAt] of entries) {
      const t = new Date(searchedAt).getTime();
      if (!Number.isFinite(t) || t < cutoff) {
        this.recent.delete(id);
        persistence.forgetRecent(id).catch(() => {});
        continue;
      }
      if (items.length >= limit) continue; // keep sweeping, but stop collecting

      const product = await this._resolveAny(id);
      if (!product) {
        this.recent.delete(id);
        persistence.forgetRecent(id).catch(() => {});
        continue;
      }
      // Out of this user's scope: skipped, never forgotten for everyone else.
      if (!inScope(product)) continue;
      const ageH = (Date.now() - t) / 3600_000;
      items.push({
        ...this.withSummary(product),
        searchedAt,
        ageHours: Math.round(ageH * 10) / 10,
        // How much longer it stays pinned. Never negative: an expired entry has
        // already been dropped above.
        expiresInHours: Math.max(0, Math.round((config.recentTtlHours - ageH) * 10) / 10),
        source: product._transient ? 'link' : 'catalog',
      });
    }

    return { total: items.length, ttlHours: config.recentTtlHours, items };
  }

  /**
   * Unpin a recent search. The saved comparison is untouched — dismissing a
   * card off the dashboard should not throw away an expensive report.
   */
  async forgetRecent(id) {
    this.recent.delete(id);
    await persistence.forgetRecent(id).catch(() => {});
  }

  /**
   * Every saved comparison, newest first — the backing list for the /reports
   * page.
   *
   * Reads the comparison map rather than the catalog on purpose: a product
   * compared from a pasted link is deliberately absent from the catalog grid,
   * and those are exactly the reports a user has no other way to find again.
   */
  savedReports({ q = '', page = 1, pageSize = 24, freshOnly = false } = {}) {
    const nq = normalizeText(q);
    const terms = nq ? nq.split(' ').filter(Boolean) : [];

    let rows = this._visibleComparisons()
      .map((c) => {
        const competitors = Object.entries(c.competitors || {});
        const matched = competitors.filter(([, m]) => isProven(m));
        // Best = highest-scoring matched competitor; it defines the verdict the
        // report leads with.
        const best = matched.sort((a, b) => (b[1].score ?? 0) - (a[1].score ?? 0))[0];
        const age = ageHours(c);
        return {
          id: c.anchor.id,
          brand: c.anchor.brand ?? null,
          title: c.anchor.title ?? null,
          image: c.anchor.image ?? null,
          url: c.anchor.url ?? null,
          matchType: best?.[1]?.matchType ?? 'NO MATCH',
          confidence: best?.[1]?.score ?? null,
          bestPlatform: best?.[0] ?? null,
          matchedCount: c.summary?.matchedCount ?? 0,
          prices: c.summary?.prices ?? {},
          cheapest: c.summary?.cheapest ?? null,
          reviewCount: c.summary?.reviewCount ?? 0,
          outcome: outcomeOf(c.competitors),
          pricesOutdated: outdatedPrices(c),
          conflicts: c.competitors?.ajio?.conflicts?.length ?? 0,
          matchedAt: c.matchedAt ?? null,
          ageHours: age == null ? null : Math.round(age * 10) / 10,
          fresh: isFresh(c),
          // How long this stays replayable. Never negative:
          // a stale entry reports 0, and the next view re-scrapes it.
          expiresInHours:
            age == null ? null : Math.max(0, Math.round((config.reportTtlHours - age) * 10) / 10),
          // Whether this product is in the ingested catalog or arrived as a link.
          source: this.byId.get(c.anchor.id)?._transient ? 'link' : 'catalog',
          _search: normalizeText(`${c.anchor.brand || ''} ${c.anchor.title || ''} ${c.anchor.id}`),
        };
      });

    if (terms.length) rows = rows.filter((r) => terms.every((t) => r._search.includes(t)));
    if (freshOnly) rows = rows.filter((r) => r.fresh);
    rows.sort((a, b) => new Date(b.matchedAt || 0) - new Date(a.matchedAt || 0));

    const total = rows.length;
    const start = (page - 1) * pageSize;
    const items = rows.slice(start, start + pageSize).map(({ _search, ...r }) => r);
    return {
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize) || 1,
      ttlHours: config.reportTtlHours,
      freshCount: rows.filter((r) => r.fresh).length,
      items,
    };
  }

  /**
   * Every saved comparison flattened into business rows, filtered.
   *
   * The filter set is deliberately the merchandising one — category, gender,
   * brand, price band, competitive position — not the engine's vocabulary. A
   * category manager exports "women's footwear where a rival undercuts us",
   * never "comparisons whose myntra competitor has status=matched".
   *
   * Rows are derived on read rather than stored: a comparison is the durable
   * artefact, and deriving keeps the export right when the taxonomy or the
   * recommendation logic changes.
   */
  exportRows(filters = {}) {
    const {
      q = '', brands = [], categories = [], genders = [], sizes = [],
      position = 'all', matched = 'all', freshOnly = false,
      minPrice = null, maxPrice = null,
    } = filters;

    const nq = normalizeText(q);
    const terms = nq ? nq.split(' ').filter(Boolean) : [];
    const has = (list, v) => !list.length || list.includes(v);

    const rows = [];
    for (const cmp of this._visibleComparisons()) {
      const row = toExportRow(cmp);

      // `category`/`gender` are null when nothing could be derived; those rows
      // answer to the explicit 'unclassified' filter value, never to a real
      // category, so an export of "T-Shirts" can't quietly include unknowns.
      if (!has(categories, row.category ?? 'unclassified')) continue;
      if (!has(genders, row.gender ?? 'unspecified')) continue;
      if (!has(brands, row.brand)) continue;
      // A row answers a size filter if it is sold in ANY of the chosen sizes;
      // picking S and M means "S or M", the way every storefront reads it.
      if (sizes.length && !sizes.some((s) => row.sizes.includes(s))) continue;
      if (freshOnly && !row.fresh) continue;
      if (matched === 'matched' && row.matchedCount === 0) continue;
      if (matched === 'unmatched' && row.matchedCount > 0) continue;
      if (position !== 'all' && row.posture !== position) continue;
      if (minPrice != null && (row.cliqPrice == null || row.cliqPrice < minPrice)) continue;
      if (maxPrice != null && (row.cliqPrice == null || row.cliqPrice > maxPrice)) continue;
      if (terms.length) {
        const hay = normalizeText(`${row.brand || ''} ${row.title || ''} ${row.id}`);
        if (!terms.every((t) => hay.includes(t))) continue;
      }
      rows.push(row);
    }

    // Biggest competitive exposure first: the rows where a rival undercuts CLIQ
    // by the most money are the ones a merchandiser acts on today.
    rows.sort((a, b) => (b.priceGap ?? -Infinity) - (a.priceGap ?? -Infinity));
    return rows;
  }

  /**
   * The filter vocabulary the export UI offers, with counts, derived from what
   * is actually saved. Offering a category with nothing behind it produces an
   * empty spreadsheet and a support ticket.
   *
   * Counts are relative to the filter set passed in, the way a storefront does
   * it: with Polo selected, "The Souled Store 2" has to become 0, or the panel
   * invites a combination that exports nothing. Each group is counted against
   * every OTHER group but not itself — a brand list that narrowed to the brand
   * you just ticked could never be widened to a second brand.
   *
   * The vocabulary and its order still come from the unfiltered set, so options
   * keep their places instead of resequencing under the cursor, and a value
   * that currently selects nothing is reported at 0 rather than vanishing —
   * "this exists but not here" is information; a shrinking list is not.
   */
  exportFacets(filters = {}) {
    const all = this.exportRows();
    const view = (overrides) => this.exportRows({ ...filters, ...overrides });

    const vocabulary = (key, labelKey) => {
      const m = new Map();
      for (const r of all) {
        const value = r[key] ?? (key === 'category' ? 'unclassified' : 'unspecified');
        const hit = m.get(value) || { value, label: r[labelKey], count: 0 };
        hit.count++;
        m.set(value, hit);
      }
      return [...m.values()].sort((a, b) => b.count - a.count);
    };
    const counted = (key, rows) => {
      const m = new Map();
      for (const r of rows) {
        const value = r[key] ?? (key === 'category' ? 'unclassified' : 'unspecified');
        m.set(value, (m.get(value) || 0) + 1);
      }
      return m;
    };
    const withCounts = (vocab, counts) =>
      vocab.map((o) => ({ ...o, count: counts.get(o.value) ?? 0 }));

    const rows = view({});
    const priceRows = view({ minPrice: null, maxPrice: null });
    const positionRows = view({ position: 'all' });
    const prices = priceRows.map((r) => r.cliqPrice).filter((p) => typeof p === 'number');

    const sizeCounts = (list) => {
      const m = new Map();
      for (const r of list) for (const s of r.sizes ?? []) m.set(s, (m.get(s) || 0) + 1);
      return m;
    };
    const sizeVocab = [...sizeCounts(all).keys()].sort(compareSizes);
    const sizesNow = sizeCounts(view({ sizes: [] }));

    const brandVocab = [...all.reduce((m, r) => m.set(r.brand, (m.get(r.brand) || 0) + 1), new Map()).entries()]
      .filter(([name]) => name)
      .sort((a, b) => b[1] - a[1])
      .map(([value]) => ({ value, label: value }));
    const brandsNow = counted('brand', view({ brands: [] }));

    const posture = (list, name) => list.filter((r) => r.posture === name).length;

    return {
      total: rows.length,
      // Everything saved, ignoring the filter — the empty panel ("nothing saved
      // yet") and the empty result ("nothing matches this filter") are
      // different messages, and `total` can no longer tell them apart.
      savedTotal: all.length,
      categories: withCounts(vocabulary('category', 'categoryLabel'), counted('category', view({ categories: [] }))),
      genders: withCounts(vocabulary('gender', 'genderLabel'), counted('gender', view({ genders: [] }))),
      // Sizes are multi-valued per row, so they are tallied separately and
      // ordered XS→XL (then numerically) rather than by popularity: a size list
      // out of size order is unreadable however well it ranks.
      sizes: sizeVocab.map((value) => ({ value, label: value, count: sizesNow.get(value) ?? 0 })),
      brands: brandVocab.map((b) => ({ ...b, count: brandsNow.get(b.value) ?? 0 })),
      positions: [
        { value: 'undercut', label: 'Competitor undercuts Tata CLiQ', count: posture(positionRows, 'undercut') },
        { value: 'winning', label: 'Tata CLiQ is cheapest', count: posture(positionRows, 'winning') },
        { value: 'parity', label: 'Price parity', count: posture(positionRows, 'parity') },
      ],
      matchedCount: rows.filter((r) => r.matchedCount > 0).length,
      freshCount: rows.filter((r) => r.fresh).length,
      // The price band is the range still reachable under the other filters, so
      // the min/max placeholders describe the data the user can actually select.
      priceRange: prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null,
    };
  }

  // Comparisons that have at least one matched competitor price.
  _matchedComparisons() {
    return this._visibleComparisons().filter((c) => c.summary?.matchedCount > 0);
  }

  // Per-comparison price position from CLIQ's perspective.
  _position(c) {
    const cliq = c.summary.prices.tatacliq;
    const comps = Object.entries(c.summary.prices).filter(([k, v]) => k !== 'tatacliq' && typeof v === 'number');
    if (cliq == null || !comps.length) return null;
    const cheapestComp = comps.reduce((a, b) => (b[1] < a[1] ? b : a));
    const gap = cliq - cheapestComp[1]; // >0 → CLIQ costlier (dealer undercuts)
    return { cliq, cheapestComp: { platform: cheapestComp[0], price: cheapestComp[1] }, gap };
  }

  stats() {
    const withCmp = this._matchedComparisons();
    const cliqCheapest = withCmp.filter((c) => c.summary.cheapest?.platform === 'tatacliq').length;
    const topBrands = [...this.visibleBrands().entries()]
      .sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([name, count]) => ({ name, count }));

    let win = 0, tie = 0, lose = 0, gapSum = 0, gapN = 0;
    for (const c of withCmp) {
      const p = this._position(c);
      if (!p) continue;
      if (p.gap > 0) { lose++; gapSum += p.gap; gapN++; }
      else if (p.gap < 0) win++;
      else tie++;
    }
    // Every compared product has exactly one outcome (matching/proof.mjs).
    const outcomes = { matched: 0, review: 0, no_match: 0, not_checked: 0 };
    for (const c of this._visibleComparisons()) outcomes[outcomeOf(c.competitors)]++;
    return {
      products: this._visibleProducts().length,
      outcomes,
      brands: this.visibleBrands().size,
      comparisons: this._visibleComparisons().length,
      cliqCheapest,
      cliqCheapestPct: withCmp.length ? Math.round((cliqCheapest / withCmp.length) * 100) : 0,
      positioning: { win, tie, lose, total: withCmp.length, avgUndercut: gapN ? Math.round(gapSum / gapN) : 0 },
      topBrands,
      loadedAt: this.loadedAt,
    };
  }

  // Actionable insights: where dealers most undercut CLIQ, and CLIQ's biggest wins.
  insights({ limit = 12 } = {}) {
    const rows = this._matchedComparisons()
      .map((c) => ({ c, p: this._position(c) }))
      .filter((x) => x.p);
    const shape = ({ c, p }) => ({
      id: c.anchor.id, brand: c.anchor.brand, title: c.anchor.title, image: c.anchor.image,
      cliqPrice: p.cliq, competitor: p.cheapestComp, gap: p.gap,
      prices: c.summary.prices, pricesOutdated: outdatedPrices(c),
    });
    const undercuts = rows.filter((x) => x.p.gap > 0).sort((a, b) => b.p.gap - a.p.gap).slice(0, limit).map(shape);
    const wins = rows.filter((x) => x.p.gap < 0).sort((a, b) => a.p.gap - b.p.gap).slice(0, limit).map(shape);
    return { undercuts, wins };
  }
}

export const store = new Store();
