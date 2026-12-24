import { store } from '../store.mjs';
import { matchAnchor } from '../matching/matcher.mjs';
import { buildReport } from '../matching/report.mjs';
import { parseCliqProductId, fetchCliqAnchor } from '../sources/tatacliq.mjs';
import { ageHours } from '../cache/persistence.mjs';
import { config } from '../config.mjs';
import { readFresh } from '../cache/fetch-cache.mjs';
import { setListingStock } from '../matching/listing-stock.mjs';
import { listingKey } from '../matching/verdicts.mjs';
import { suggestDitto } from '../matching/registry.mjs';
import { browse } from '../browse.mjs';
import { importJobs } from '../import/jobs.mjs';
import { anchorErrorMessage } from '../lib/anchor.mjs';
import { inScope, scoped } from '../auth/scope.mjs';

export default async function productRoutes(fastify) {
  /**
   * Resolve a pasted Tata CLIQ product link (or bare product id) to something
   * the report routes can serve.
   *
   * Products outside the ingested catalog are fetched from their PDP and
   * registered transiently — the ingested corpus is a starting point, not a
   * limit on what can be compared.
   */
  fastify.get('/resolve', async (req, reply) => {
    const raw = String(req.query.url || '').trim();
    if (!raw) {
      return reply.code(400).send({ error: 'missing_url', message: 'Paste a Tata CLIQ product link first.' });
    }

    const id = parseCliqProductId(raw);
    if (!id) {
      return reply.code(400).send({
        error: 'invalid_url',
        message: 'That is not a Tata CLIQ product link. Its address should contain /p- and a product number.',
      });
    }

    const existing = await store.resolve(id);
    if (existing) {
      // Arriving by link is what makes a product "recent" — including a catalog
      // product, which is otherwise buried wherever the sort happens to put it.
      const searchedAt = store.markRecent(id);
      return { id, inCatalog: !existing._transient, searchedAt, product: store.withSummary(existing) };
    }

    const res = await fetchCliqAnchor(id);
    if (!res.ok) {
      return reply.code(404).send({ error: 'product_not_found', id, reason: res.reason, message: anchorErrorMessage(id, res.reason) });
    }
    store.addTransient(res.anchor);
    const searchedAt = store.markRecent(id);
    return { id, inCatalog: false, searchedAt, product: store.withSummary(res.anchor) };
  });

  /**
   * Products looked up by link in the last couple of days, newest first.
   *
   * Backs the strip pinned above the catalog grid: a link-sourced product is
   * deliberately absent from the catalog itself, so without this the only way
   * back to one you just compared is the saved-reports page or the original
   * URL.
   */
  fastify.get('/recent', async (req) => {
    const limit = Math.min(48, Math.max(1, Number(req.query.limit) || config.recentLimit));
    return store.recentSearches({ limit });
  });

  // Unpin a recent search without waiting for it to age out.
  fastify.delete('/recent/:id', async (req) => {
    await store.forgetRecent(req.params.id);
    return { id: req.params.id, removed: true };
  });

  // Paginated catalog with comparison summaries.
  fastify.get('/products', async (req) => {
    const {
      q = '', brand = '', page = '1', pageSize = '24', sort = 'relevance', comparedOnly = 'false',
    } = req.query;
    return store.query({
      q, brand,
      page: Math.max(1, Number(page)),
      pageSize: Math.min(60, Math.max(1, Number(pageSize))),
      sort,
      comparedOnly: comparedOnly === 'true',
    });
  });

  /**
   * Fetch the comparison for an anchor, reusing a saved one when it is still
   * within the TTL. A match costs three storefronts' worth of scraping, so the
   * same product is never compared twice in a day unless explicitly refreshed.
   *
   * In-flight dedupe: a hover-prefetch, a click, and a report open can all ask
   * for the same uncached product within a second. One live match runs; every
   * caller awaits the same promise. This is also what makes hover-prefetch
   * effective — the click joins work that started when the cursor arrived.
   */
  const inFlight = new Map(); // anchor.id -> Promise<comparison>

  function startMatch(anchor, { fresh = false } = {}) {
    const key = fresh ? `${anchor.id}|fresh` : anchor.id;
    let p = inFlight.get(key) || inFlight.get(`${anchor.id}|fresh`);
    if (p) return p;
    const run = () => matchAnchor(anchor, { minScore: config.matchMinScore, strictSku: config.strictSku });
    p = (fresh ? readFresh(run) : run())
      .then((cmp) => {
        store.setComparison(anchor.id, cmp);
        return cmp;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  }

  async function comparisonFor(anchor, refresh) {
    if (!refresh) {
      const saved = await store.getFreshComparison(anchor.id);
      if (saved) return { cmp: saved, cached: true };
    }
    const cmp = await startMatch(anchor, { fresh: refresh });
    return { cmp, cached: false };
  }

  /**
   * Fire-and-forget warm-up, called on card hover. Starts the live match the
   * moment purchase intent appears, so the click that follows lands on a warm
   * or in-flight comparison instead of a 10-second cold one. Answers 202
   * immediately; errors surface on the eventual GET, not here.
   */
  fastify.post('/products/:id/prefetch', async (req, reply) => {
    const anchor = await store.resolve(req.params.id);
    if (!anchor) return reply.code(404).send({ error: 'product_not_found', message: 'That product is not in PriceLens yet.' });
    const saved = await store.getFreshComparison(anchor.id);
    if (saved) return reply.code(200).send({ status: 'cached' });
    startMatch(anchor).catch(() => {});
    return reply.code(202).send({ status: inFlight.has(anchor.id) ? 'matching' : 'started' });
  });

  // Cache provenance for the screens: a replayed report says so, and
  // says how old it is, instead of implying the prices were just fetched.
  const provenance = (cmp, cached) => ({
    cached,
    savedAt: cmp.matchedAt,
    ageHours: ageHours(cmp) == null ? null : Math.round(ageHours(cmp) * 10) / 10,
    ttlHours: config.reportTtlHours,
  });

  // Product detail with full 3-way comparison. Matches live on cache miss.
  fastify.get('/products/:id', async (req, reply) => {
    const anchor = await store.resolve(req.params.id);
    if (!anchor) return reply.code(404).send({ error: 'product_not_found', message: 'That product is not in PriceLens yet.' });

    const { cmp, cached } = await comparisonFor(anchor, req.query.refresh === 'true');
    return { ...cmp, ...provenance(cmp, cached) };
  });

  /**
   * Full Product Match Comparison Report.
   * Replays a saved comparison when one is fresh; matches live otherwise.
   * `?refresh=true` forces a re-match. The report itself is derived
   * synchronously from the comparison, so a hit never touches the network.
   */
  fastify.get('/products/:id/report', async (req, reply) => {
    const anchor = await store.resolve(req.params.id);
    if (!anchor) return reply.code(404).send({ error: 'product_not_found', message: 'That product is not in PriceLens yet.' });

    const { cmp, cached } = await comparisonFor(anchor, req.query.refresh === 'true');
    return { ...buildReport(cmp), ...provenance(cmp, cached) };
  });

  /**
   * "It is on Myntra, here": hand the engine a competitor listing to check for
   * this product. The listing is fetched and has to pass the same proof as any
   * other; this only makes sure it is looked at. Returns the fresh comparison.
   */
  fastify.post('/products/:id/suggest', async (req, reply) => {
    const anchor = await store.resolve(req.params.id);
    if (!anchor) return reply.code(404).send({ error: 'product_not_found', message: 'That product is not in PriceLens yet.' });
    const url = String(req.body?.url || '');
    const platform = /(^|\.)myntra\.com\//.test(url.replace(/^https?:\/\//, '')) ? 'myntra' : /(^|\.)ajio\.com\//.test(url.replace(/^https?:\/\//, '')) ? 'ajio' : null;
    const hint = platform && await suggestDitto(anchor.id, platform, url, anchor.image);
    if (!hint) return reply.code(400).send({ error: 'bad_listing_url', message: 'Paste the address of a Myntra or Ajio product page.' });
    return startMatch(anchor, { fresh: true });
  });

  // Force a fresh live match: neither the saved comparison nor saved search
  // answers are used. Joins a fresh match that is already running.
  fastify.post('/products/:id/match', async (req, reply) => {
    const anchor = await store.resolve(req.params.id);
    if (!anchor) return reply.code(404).send({ error: 'product_not_found', message: 'That product is not in PriceLens yet.' });
    return startMatch(anchor, { fresh: true });
  });

  /**
   * Record a competitor listing's sizes and stock, read off its product page.
   *
   * Ajio publishes sizes on the product page only, and that page refuses the
   * engine's requests, so the size list has to be read in a browser and handed
   * in. It is kept per listing (matching/listing-stock.mjs), so it survives a
   * re-match and serves every CLIQ size that points at the listing.
   */
  fastify.post('/listings/:platform/:id/sizes', async (req, reply) => {
    const { platform, id } = req.params;
    const sizes = (Array.isArray(req.body?.sizes) ? req.body.sizes : [])
      .map((s) => ({ size: String(s?.size ?? '').trim(), available: s?.available !== false }))
      .filter((s) => s.size && s.size.length <= 12);
    if (!['myntra', 'ajio'].includes(platform) || !sizes.length || sizes.length > 60) {
      return reply.code(400).send({ error: 'bad_sizes', message: 'Give a Myntra or Ajio listing and between 1 and 60 sizes.' });
    }
    // File it under the listing (its URL code on Ajio), which the id given may
    // be one size of; the saved comparisons know the URL.
    let updated = 0, listing = id;
    for (const [, cmp] of store.comparisons) {
      if (!inScope(cmp?.anchor)) continue;
      const m = cmp?.competitors?.[platform];
      if (m?.status === 'matched' && String(m.product?.id) === String(id)) { updated++; listing = m.product; }
    }
    // A user limited to some brands/categories may only file sizes for a
    // listing one of their own products points at.
    if (scoped() && !updated && ![...store.comparisons.values()].some((c) => inScope(c?.anchor)
      && c.competitors?.[platform]?.product && listingKey(platform, c.competitors[platform].product) === listingKey(platform, id))) {
      return reply.code(404).send({ error: 'listing_not_found', message: 'That listing is not in PriceLens yet.' });
    }
    await setListingStock(platform, listing, sizes);
    return { ok: true, updated };
  });

  /**
   * Every comparison already generated and saved, newest first.
   * Backs the /reports page — including link-sourced products, which are the
   * ones with no other route back.
   */
  fastify.get('/reports', async (req) => {
    const { q = '', page = '1', pageSize = '24', freshOnly = 'false' } = req.query;
    return store.savedReports({
      q,
      page: Math.max(1, Number(page)),
      pageSize: Math.min(100, Math.max(1, Number(pageSize))),
      freshOnly: freshOnly === 'true',
    });
  });

  /**
   * The compared products, filtered, sorted and paged, with a count beside
   * every option (browse.mjs). Every filter takes several values, separated by
   * commas or repeated.
   */
  fastify.get('/browse', async (req) => {
    const batches = importJobs.list({ limit: 50 }).jobs.map((j) => ({ id: j.id, label: `${j.filename}, ${String(j.createdAt).slice(0, 10)}`, products: importJobs.productsOf(j.id) }));
    return browse(store.savedComparisons(), req.query, batches);
  });

  // Brand facet list.
  fastify.get('/brands', async () => {
    return {
      brands: [...store.visibleBrands().entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, count]) => ({ name, count })),
    };
  });
}
