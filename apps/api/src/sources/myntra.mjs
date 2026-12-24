/**
 * Myntra source adapter (gateway API + cookie warming).
 *
 * Myntra's storefront HTML embeds only the top ~32 hits. Its real search
 * gateway (gateway/v2/search) returns 100 per page and paginates deep, but it's
 * Akamai-protected. We warm cookies (bm_sz/_abck) from a normal page load, then
 * call the gateway with those cookies + the x-myntra-app header — giving full
 * catalog recall. Falls back to HTML parsing if the gateway is unavailable.
 */
import { extractJsonAfter, getProxyDispatcher } from '../lib/http.mjs';
import { parseMeasurement, unitOf } from '../lib/format.mjs';
import { cached, cacheKey, TTL } from '../cache/fetch-cache.mjs';
import { pace, penalize, reward } from '../lib/pacer.mjs';
import { reasonOf } from '../lib/reasons.mjs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const APP_HEADER = 'deviceID=pricelens;reqChannel=web;appFamily=MyntraRetailWeb;';

let _cookie = null;
let _cookieAt = 0;
const COOKIE_TTL = 10 * 60 * 1000;

/**
 * fetch() with a hard deadline. Every network call in this adapter goes through
 * it — an unbounded request is a batch-run hazard, not just a slow page.
 */
async function fetchWithTimeout(url, init = {}, timeoutMs) {
  const timeout = timeoutMs || Number(process.env.HTTP_TIMEOUT_MS || 20000);
  // Respect PROXY_HOSTS scoping (datacenter deploys need myntra.com routed
  // through the residential proxy — Akamai walls it just like Ajio).
  const dispatcher = await getProxyDispatcher(url);
  // Human pacing: every Myntra call goes through the bucket + jitter. The
  // deadline starts AFTER it: waiting our turn is not the network being slow.
  // It used to start before, so a queue of paced calls outlasted the gateway's
  // 4 s deadline, aborted unsent, and read as an Akamai tarpit (41 false
  // 5-minute fallbacks in one 334-listing run).
  await pace(url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, ...(dispatcher ? { dispatcher } : {}) });
    if (res.status === 403 || res.status === 429) penalize(url, `HTTP ${res.status}`);
    else if (res.ok) reward(url);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function mergeSetCookie(prev, setCookies) {
  const jar = new Map();
  for (const c of (prev || '').split('; ').filter(Boolean)) {
    const i = c.indexOf('=');
    if (i > 0) jar.set(c.slice(0, i), c.slice(i + 1));
  }
  for (const sc of setCookies || []) {
    const first = sc.split(';')[0];
    const i = first.indexOf('=');
    if (i > 0) jar.set(first.slice(0, i).trim(), first.slice(i + 1).trim());
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function warmCookies(force = false) {
  if (!force && _cookie && Date.now() - _cookieAt < COOKIE_TTL) return _cookie;
  // Forced warms START OVER with an empty jar. Akamai's _abck cookie carries a
  // per-client bot score that only worsens for a jar that keeps hitting the
  // gateway without ever executing JS — an aged jar gets TARPITTED (a fresh
  // server answered in 3s while a 30-minute-old one took 22s for the same
  // product). A fresh identity every warm keeps the score at newcomer level.
  if (force) _cookie = null;
  const res = await fetchWithTimeout('https://www.myntra.com/tshirts', {
    headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en-IN,en;q=0.9' },
  });
  await res.text();
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  _cookie = mergeSetCookie(_cookie, setCookies);
  _cookieAt = Date.now();
  return _cookie;
}

/**
 * Pre-warm the Akamai cookie jar so the FIRST interactive match never pays the
 * storefront round-trip. Called at server boot and on an interval; failures are
 * silent — the next real search warms lazily as before.
 */
export function prewarmMyntra(intervalMs = 8 * 60 * 1000) {
  warmCookies(true).catch(() => {});
  const timer = setInterval(() => warmCookies(true).catch(() => {}), intervalMs);
  timer.unref?.(); // never keep the process alive for this
  return timer;
}

function mapProduct(p) {
  const sizes = p.sizes ? String(p.sizes).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const inventory = Array.isArray(p.inventoryInfo)
    ? p.inventoryInfo.map((i) => ({ size: i.label, available: !!i.available, count: i.inventory ?? null }))
    : [];
  const colours = Array.isArray(p.colourVariants)
    ? p.colourVariants.map((c) => ({ color: c.color || c.colour, id: c.styleId })).filter((c) => c.color)
    : [];
  return {
    source: 'myntra',
    id: String(p.productId),
    brand: (p.brand || '').trim(),
    title: (p.productName || '').trim(),
    color: p.primaryColour || null,
    gender: p.gender ? String(p.gender).toLowerCase() : null,
    articleType: p.articleType || null,
    mrp: p.mrp ?? null,
    price: p.price ?? null,
    currency: 'INR',
    priceAt: new Date().toISOString(), // kept with the answer, so a reused search says how old its prices are
    // `p.discount` is the rupee AMOUNT off, not a percentage — reading it as a
    // percent produced "600% OFF" on a ₹1099→₹499 item. Derive the percentage
    // from mrp/price whenever both are present, and only fall back to
    // `p.discount` when it is plausibly already a percentage.
    discountPercent:
      p.mrp && p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100)
      : p.discount != null && Number(p.discount) <= 100 ? Number(p.discount)
      : null,
    rating: p.rating ? Number(Number(p.rating).toFixed(2)) : null,
    ratingCount: p.ratingCount ?? null,
    image: p.searchImage || (Array.isArray(p.images) && p.images[0]?.src) || null,
    // The listing already carries the whole photoshoot — no PDP needed to see it.
    images: Array.isArray(p.images) ? [...new Set(p.images.map((i) => i?.src).filter(Boolean))] : [],
    url: p.landingPageUrl ? `https://www.myntra.com/${p.landingPageUrl}` : null,
    sizes,
    inventory,
    colourVariants: colours,
  };
}

/**
 * Gateway tarpit circuit-breaker.
 *
 * After a burst of gateway calls (~17 matches in a minute measured), Akamai
 * flips this client into TARPIT mode: requests hang until our own timeout
 * instead of answering. Meanwhile the HTML fallback keeps working — so waiting
 * is pure loss. Detection: a gateway TIMEOUT (not an HTTP error). Response:
 * skip the gateway entirely for a cooldown and serve searches from the HTML
 * fallback (~1s), then probe again.
 */
let gatewayCoolUntil = 0;
const GATEWAY_COOLDOWN_MS = 5 * 60 * 1000;
// The gateway answers in <1.5s when healthy; 4s means a tarpitted call costs
// one 4s hiccup (which also arms the breaker) instead of a 20s stall.
const GATEWAY_TIMEOUT_MS = 4000;

export const gatewayTarpitted = () => Date.now() < gatewayCoolUntil;
/** Milliseconds until the gateway is tried again (0 = now). */
export const gatewayReadyIn = () => Math.max(0, gatewayCoolUntil - Date.now());

async function gatewayPage(query, offset, rows, attempt = 1, rf = '') {
  const cookie = await warmCookies(attempt > 1);
  const url = `https://www.myntra.com/gateway/v2/search/${encodeURIComponent(query)}?rows=${rows}&o=${offset}${rf ? `&rf=${encodeURIComponent(rf)}` : ''}`;
  let res;
  try {
    res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json',
        'Accept-Language': 'en-IN,en;q=0.9',
        Referer: `https://www.myntra.com/${encodeURIComponent(query).replace(/%20/g, '-')}`,
        'x-myntra-app': APP_HEADER,
        Cookie: cookie,
      },
    }, GATEWAY_TIMEOUT_MS);
  } catch (err) {
    if (err.name === 'AbortError') {
      gatewayCoolUntil = Date.now() + GATEWAY_COOLDOWN_MS;
      console.warn('[myntra] gateway tarpitted — falling back to HTML search for 5 min');
      throw new Error('gateway tarpit');
    }
    throw err;
  }
  if ((res.status === 401 || res.status === 403) && attempt < 2) {
    return gatewayPage(query, offset, rows, attempt + 1, rf);
  }
  if (!res.ok) throw new Error(`gateway HTTP ${res.status}`);
  return res.json();
}

/** HTML fallback (top ~32) if the gateway is blocked. */
/**
 * Storefront HTML search — the path that keeps working when Akamai tarpits the
 * gateway. The SSR payload embeds the top ~50 hits (verified live; `&p=2` is
 * ignored server-side — page 2 hydrates client-side and returns the same 50),
 * so the practical fallback pool is ~50/query × 4 unioned queries ≈ 100–150
 * candidates. Smaller than the gateway's 200–400, but measured at 11/12
 * matches on a live sample.
 */
// &p= is ignored, but each SORT order embeds a different top slice: measured on
// a 97-hit query, default + new + discount + popularity covered all 97, and a
// ditto absent from the default 38 sat at #6 under sort=new. `pages` therefore
// buys depth here the way it does on the gateway.
// A narrow result set is read to the end even at depth 1, and a deep search
// reads every order: a burgundy trolley bag sat only under sort=discount (#1 of
// 17 for its own colour-narrowed query, absent from the default 15).
const HTML_SORTS = ['', 'new', 'discount'];
const HTML_SMALL_SET = 150;
async function htmlFallback(query, limit, pages = 1) {
  const slug = encodeURIComponent(query.trim()).replace(/%20/g, '-');
  const byId = new Map();
  let total = 0;
  const depth = pages > 1 ? HTML_SORTS.length : 1;
  for (const [i, sort] of HTML_SORTS.entries()) {
    if (i >= depth && !(total > 0 && total <= HTML_SMALL_SET)) break;
    const res = await fetchWithTimeout(`https://www.myntra.com/${slug}?rawQuery=${encodeURIComponent(query.trim())}${sort ? `&sort=${sort}` : ''}`, {
      headers: { 'User-Agent': UA, Accept: 'text/html', Referer: 'https://www.myntra.com/' },
    });
    if (!res.ok) throw new Error(`search page HTTP ${res.status}`);
    const html = await res.text();
    const data = extractJsonAfter(html, 'window.__myx =') || extractJsonAfter(html, 'window.__myx=');
    // A page without its data block is a refusal or a change on Myntra's side.
    if (!data) throw new Error('search page has no data block');
    total = data?.searchData?.results?.totalCount ?? total;
    for (const p of data?.searchData?.results?.products || []) if (p.productId && !byId.has(String(p.productId))) byId.set(String(p.productId), mapProduct(p));
    if (byId.size >= total) break; // already have the whole result set
  }
  // `fallback`: this view is the storefront's top slices, not the search API.
  return { total: total || byId.size, candidates: [...byId.values()].slice(0, limit), fallback: true };
}

// ── Detail (PDP) tier ─────────────────────────────────────────

/** Strip Myntra's HTML-ish descriptor markup down to plain text. */
function plain(s) {
  return String(s || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Myntra's size chart, in the canonical cross-platform shape.
 *
 * Unlike CLIQ there is no separate size-guide endpoint: the measurements ride
 * along on each entry of `pdpData.sizes` (the same array that carries stock),
 * as `measurements:[{name,value,unit,measurementType}]`. The lowercase
 * `pdpData.sizechart` key holds only the illustration URL — an earlier reading
 * of `sizeChart` (capital C) matched nothing, which is why Myntra used to
 * report no chart at all.
 *
 * `measurementType` is GARMENT or BODY. It is carried through per axis, because
 * comparing a body measurement against a garment one invents differences.
 */
export function extractSizeGuide(d) {
  const table = [];
  const axisOrder = [];
  const units = new Set();
  const chartUnit = (d?.sizes || []).flatMap((s) => s?.measurements || []).map((m) => unitOf(m?.unit)).find(Boolean) ?? 'inch';

  for (const s of d?.sizes || []) {
    const size = String(s?.label ?? '').trim();
    if (!size) continue;
    const measurements = {};
    const basis = {};
    for (const m of s.measurements || []) {
      const name = String(m?.name || '').trim();
      if (!name) continue;
      // No unit on this one: the unit the rest of the chart names, else inches
      // (what Myntra publishes). It used to fall through to centimetres.
      const unit = unitOf(m.unit) ?? chartUnit;
      // Myntra carries minValue/maxValue beside value; when they differ the
      // measurement is a range and collapsing it to `value` loses the spread.
      // An unset end comes as 0 and is not an end: [0, 38] would agree with
      // every smaller number.
      const lo = parseMeasurement(m?.minValue, unit);
      const hi = parseMeasurement(m?.maxValue, unit);
      const own = parseMeasurement(m?.value, unit);
      const ends = [lo?.lo, hi?.hi, own?.lo, own?.hi].filter((v) => v != null);
      if (!ends.length) continue;
      const rangeLo = Math.min(...ends);
      const rangeHi = Math.max(...ends);
      measurements[name] = {
        [unit]: own?.value ?? (rangeLo + rangeHi) / 2,
        ...(rangeLo !== rangeHi ? { [`${unit}Range`]: [rangeLo, rangeHi] } : {}),
      };
      units.add(unit);
      basis[name] = String(m.measurementType || m.type || '').toUpperCase() === 'BODY' ? 'body' : 'garment';
      if (!axisOrder.includes(name)) axisOrder.push(name);
    }
    if (!Object.keys(measurements).length) continue;
    // Footwear ships uk_size / us_size / euro_size here instead of a brand
    // label. They are scale conversions of one size, not measurements, so they
    // travel beside the row rather than becoming chart columns.
    const scaleList = s.allSizesList || [];
    const scaleOf = (re) => scaleList.find((a) => re.test(a?.scaleCode || ''))?.sizeValue ?? null;
    const scales = { uk: scaleOf(/^uk/i), us: scaleOf(/^us/i), euro: scaleOf(/^euro/i) };

    table.push({
      size,
      // Myntra's scale list carries the brand's own label when it differs from
      // the Myntra-normalised one (e.g. brand "40" shown as size "M").
      brandSize: scaleOf(/brand/i) ?? size,
      available: s.available ?? null,
      measurements,
      basis,
      ...(scales.uk || scales.us || scales.euro ? { scales } : {}),
    });
  }

  const imageUrl =
    typeof d?.sizechart?.sizeRepresentationUrl === 'string' ? d.sizechart.sizeRepresentationUrl
    : typeof d?.sizechart?.sizeChartUrl === 'string' ? d.sizechart.sizeChartUrl
    : null;

  if (!table.length && !imageUrl) return null;
  return {
    imageUrl,
    dimensions: axisOrder,
    table,
    units: [...units],
    rows: table.length,
  };
}

/**
 * Fetch a Myntra PDP and pull the detail tier the comparison report needs.
 *
 * The PDP HTML embeds the full `window.__myx` payload — `articleAttributes`
 * (Closure / Fabrics / Neck / Number of Pockets / Wash Care / Weave Type …),
 * `descriptors`, media counts, offers, serviceability and stock flags — so no
 * headless browser is required. Never throws: returns { available:false }.
 */
/**
 * A remembered listing, re-fetched LIVE (never from cache): today's price and
 * whether it is still sold. null when it is gone or unreadable — the matcher
 * then simply has nothing extra to check.
 */
export async function probeMyntraListing(entry) {
  const d = await fetchMyntraDetailLive({ url: entry.url });
  if (!d.available || d.price == null) return null;
  // A hinted listing has no snapshot yet: its identity comes off the page.
  const known = entry.listing?.title ? entry.listing : { brand: d.brand, title: d.title, color: d.color, gender: d.gender, image: d.images?.[0] ?? null, images: d.images ?? [] };
  return { source: 'myntra', ...known, id: entry.id, url: entry.url, price: d.price, mrp: d.mrp ?? known.mrp, currency: 'INR', priceAt: new Date().toISOString(), inStock: d.inStock,
    // Read live just now: the sizes and stock on the same page (the cached PDP can be a month old).
    sizes: d.sizes, inventory: d.inventory };
}

export async function fetchMyntraDetail(product, opts = {}) {
  const code = product?.id;
  if (!code) return fetchMyntraDetailLive(product, opts);
  // The same competitor product is a candidate for many anchors, and its specs
  // and size chart do not change — only its price, which comes from search.
  return cached(
    cacheKey.pdp('myntra2', code),
    TTL.pdp,
    () => fetchMyntraDetailLive(product, opts),
    { estBytes: 450_000, skip: (d) => !d?.available },
  );
}

async function fetchMyntraDetailLive(product, { timeoutMs } = {}) {
  const url = product?.url || (product?.id ? `https://www.myntra.com/product/${product.id}` : null);
  if (!url) return { available: false, reason: 'no_product_page' };
  try {
    const res = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en-IN,en;q=0.9' } },
      timeoutMs,
    );
    if (!res.ok) {
      return { available: false, reason: res.status === 403 ? 'blocked' : `HTTP ${res.status}` };
    }
    const html = await res.text();
    const root = extractJsonAfter(html, 'window.__myx =') || extractJsonAfter(html, 'window.__myx=');
    const d = root?.pdpData;
    if (!d) return { available: false, reason: 'page_not_read' };

    // articleAttributes uses the literal string "NA" for absent values — drop
    // those so they never read as a real difference in the report.
    const attributes = {};
    for (const [k, v] of Object.entries(d.articleAttributes || {})) {
      if (v != null && String(v).trim() && String(v).trim().toUpperCase() !== 'NA') attributes[k] = v;
    }

    const descriptors = {};
    for (const x of d.descriptors || []) if (x?.title) descriptors[x.title] = plain(x.description);
    const description =
      descriptors.description ||
      plain((d.productDetails || []).find((p) => /product details/i.test(p?.title || ''))?.description) ||
      null;

    const imageUrls = [];
    for (const album of d.media?.albums || []) {
      for (const im of album.images || []) {
        const u = im?.secureSrc || im?.src;
        if (u && !imageUrls.includes(u)) imageUrls.push(u);
      }
    }

    const sizeGuide = extractSizeGuide(d);

    return {
      available: true,
      title: d.name || null,
      brand: d.brand?.name || null,
      color: d.baseColour || null,
      description,
      styleNote: descriptors.style_note || null,
      sizeFitDesc: descriptors.size_fit_desc || null,
      attributes,
      bulletPoints: Object.keys(attributes).length,
      gender: d.analytics?.gender ? String(d.analytics.gender).toLowerCase() : null,
      categoryPath: [d.analytics?.masterCategory, d.analytics?.subCategory, d.analytics?.articleType]
        .filter(Boolean),
      countryOfOrigin: d.countryOfOrigin || null,
      manufacturer: typeof d.manufacturer === 'string' ? d.manufacturer : null,
      returnPolicy: d.serviceability?.returnPeriod
        ? `${d.serviceability.returnPeriod} Days Return`
        : (d.serviceability?.descriptors || []).find((t) => /return/i.test(t)) || null,
      deliveryModes: (d.serviceability?.descriptors || []).map((t) => ({ mode: 'standard', promise: t })),
      offers: (d.offers || []).map((o) => o.title).filter(Boolean),
      imageCount: imageUrls.length,
      images: imageUrls,
      sizeGuide,
      sizes: (d.sizes || []).map((x) => String(x?.label ?? '').trim()).filter(Boolean),
      inventory: (d.sizes || []).filter((x) => String(x?.label ?? '').trim()).map((x) => ({ size: String(x.label).trim(), available: Boolean(x.available), count: null })),
      videoAvailable: (d.media?.videos || []).length > 0,
      inStock: d.flags?.outOfStock === false,
      isCOD: d.flags?.codEnabled ?? null,
      exchangeAvailable: d.flags?.isExchangeable ?? null,
      isReturnable: d.flags?.isReturnable ?? null,
      seller: (d.sellers || [])[0]?.name || null,
      rating: d.ratings?.averageRating ? Number(d.ratings.averageRating.toFixed(2)) : null,
      ratingCount: d.ratings?.totalCount ?? null,
      reviewCount: Number(d.ratings?.reviewInfo?.reviewsCount) || null,
      baseColour: d.baseColour || null,
      // Today's price. Only the registry probe reads it (live, uncached): the
      // cached PDP is for specs, and search stays the price source otherwise.
      price: d.price?.discounted ?? d.price?.mrp ?? null,
      mrp: d.price?.mrp ?? null,
    };
  } catch (err) {
    return { available: false, reason: reasonOf(err, 'myntra page') };
  }
}

/**
 * Search Myntra with deep recall. `limit` caps candidates; `pages` caps API
 * pages (100 each). Returns { total, candidates }.
 */
// pages default 1: the gateway returns 100 hits per page and the matcher
// unions FOUR queries, so a second page per query bought ~70 extra candidates
// for double the sequential search latency. Depth belongs to callers that need
// it (the audit passes pages explicitly).
export async function searchMyntra(query, opts = {}) {
  // A 10k-product run issues only ~2k DISTINCT queries: every U.S. Polo polo
  // asks the same thing. Short TTL because prices ride in search results.
  return cached(
    cacheKey.search('myntra', `${query}|${opts.limit ?? 100}|${opts.pages ?? 1}`),
    TTL.search,
    () => searchMyntraLive(query, opts),
    { estBytes: 1_376_000, skip: (r) => !r?.candidates?.length },
  );
}

// ── Exact-MRP sweep ─────────────────────────────────────────────
// Ranked search reaches only the top of a large set: U.S. Polo has 1,270 men's
// jeans on Myntra and the twin of a CLIQ "Connor Bootcut" was not in the top
// 260 for any query we asked. Myntra cannot filter on MRP, but it filters on
// price AND discount together, and a listing with MRP m at discount d sells at
// m(1 - d). So one band per 10% of discount, each with the price window that
// band implies for an MRP near CLIQ's, returns EVERY such listing whatever its
// title or rank; the matcher keeps the ones at CLIQ's MRP (93% of 229 proven
// twins share it exactly). Measured on that jean: 9 requests, 1.1 MB, all 43
// listings at MRP 2999 including the twin.
export const SWEEP_MRP_SPREAD = Number(process.env.SWEEP_MRP_SPREAD || 0.1);
const SWEEP_MAX_OFFSET = 800; // the gateway answers 400 from o=900

/** The rf filters covering every listing with MRP within ±spread of `mrp`, at any discount. */
export function myntraBands(mrp, spread = SWEEP_MRP_SPREAD) {
  const bands = [];
  for (let d = 0; d < 100; d += 10) {
    // ±1 point on the discount edges: Myntra rounds the percentage it filters on.
    const dl = Math.max(0, d - 1), dh = Math.min(100, d + 11);
    const lo = Math.max(0, Math.floor(mrp * (1 - spread) * (1 - dh / 100))), hi = Math.ceil(mrp * (1 + spread) * (1 - dl / 100));
    bands.push(`Price:${lo}.0_${hi}.0_${lo}.0 TO ${hi}.0::Discount Range:${dl}.0_${dh}.0_${dl}.0 TO ${dh}.0`);
  }
  return bands;
}

// A patient sweep (the import's retry pass) sits out up to this many gateway
// cooldowns and resumes where it stopped; an impatient one gives up at once,
// so the main pass never stalls a worker for minutes.
const PATIENT_WAITS = 1;

export async function sweepMyntra(query, mrp, { patient = false } = {}) {
  const q = `sweep:${query}@${mrp}`;
  if (!mrp) return { q, candidates: [], fallback: true };
  const byId = new Map();
  let complete = true, waits = 0;
  const ready = async () => {
    while (gatewayTarpitted()) {
      if (!patient || waits >= PATIENT_WAITS) return false;
      waits++;
      await new Promise((r) => setTimeout(r, gatewayReadyIn() + 1000));
    }
    return true;
  };
  sweep: for (const rf of myntraBands(mrp)) {
    for (let o = 0; ; o += 100) {
      if (o > SWEEP_MAX_OFFSET) { complete = false; break; }
      let page = null;
      while (!page) {
        if (!(await ready())) { complete = false; break sweep; }
        try {
          page = await cached(cacheKey.search('myntra', `${query}|rf:${rf}|o:${o}`), TTL.search,
            () => gatewayPage(query, o, 100, 1, rf).then((d) => ({ more: !!d.hasNextPage, candidates: (d.products || []).map(mapProduct) })),
            { estBytes: 150_000 });
        } catch {
          // A timeout arms the breaker: wait it out (if patient) and ask again.
          // Any other failure ends the sweep, marked incomplete.
          if (!gatewayTarpitted()) { complete = false; break sweep; }
        }
      }
      for (const c of page.candidates) byId.set(c.id, c);
      if (!page.more || !page.candidates.length) break;
    }
  }
  // An incomplete sweep is graded like the storefront fallback: not proof enough
  // to remember "no ditto" for long.
  return { q, total: byId.size, candidates: [...byId.values()], fallback: !complete };
}

async function searchMyntraLive(query, { limit = 100, pages = 1 } = {}) {
  // Breaker armed → don't even try the gateway; the HTML fallback answers in
  // ~1s while the gateway would hang to its timeout.
  // Neither path answering is an error, not an empty shelf.
  const fallback = () => htmlFallback(query, limit, pages).catch((err) => ({ total: 0, candidates: [], error: reasonOf(err, 'myntra search') }));
  if (gatewayTarpitted()) return fallback();
  try {
    const byId = new Map();
    let total = 0;
    for (let i = 0; i < pages; i++) {
      const data = await gatewayPage(query, i * 100, 100);
      total = data.totalCount ?? total;
      const prods = data.products || [];
      for (const p of prods) if (p.productId && !byId.has(String(p.productId))) byId.set(String(p.productId), mapProduct(p));
      if (!data.hasNextPage || prods.length === 0 || byId.size >= limit) break;
    }
    if (byId.size === 0) return fallback();
    return { total, candidates: [...byId.values()].slice(0, limit) };
  } catch {
    return fallback();
  }
}
