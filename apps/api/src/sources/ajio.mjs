/**
 * Ajio source adapter (pure HTTP, proxy-aware, optional browser session).
 *
 * TWO DIFFERENT WALLS, two different fixes — established by measurement:
 *
 *   SEARCH  `/api/search` gates on IP REPUTATION. Datacenter IPs get 403;
 *           residential/mobile IPs sail through. Fix: SCRAPE_PROXY.
 *   PDP     `/api/p/{code}` gates on Akamai's JS-computed `_abck` token, NOT
 *           the IP. Proven: one machine, one residential IP, one second —
 *           Node's fetch 403 with every header permutation, the same URL 200
 *           inside a Chrome tab. No proxy can mint that token.
 *           Fix: AJIO_BROWSER_COOKIES=true (see ajio-session.mjs).
 *
 * Both degrade gracefully: search returns { blocked: true }, detail returns
 * { available: false }, and the report renders "not available" rather than
 * inventing a difference.
 */
import { fetchJson } from '../lib/http.mjs';
import { parseMeasurement } from '../lib/format.mjs';
import { ajioPdpFetch, ajioBrowserEnabled } from './ajio-session.mjs';
import { config } from '../config.mjs';
import { cached, cacheKey, TTL } from '../cache/fetch-cache.mjs';
import { wantChart } from './ajio-chart-harvester.mjs';
import { reasonOf } from '../lib/reasons.mjs';

const API = 'https://www.ajio.com/api/search';
const HEADERS = {
  Accept: 'application/json',
  Referer: 'https://www.ajio.com/',
  Origin: 'https://www.ajio.com',
};

// Ajio exposes gender as a merchandising "segment" (Men / Women / Boys / Girls /
// Kids). It is the ONLY gender signal on the listing — the title has the brand
// and gender stripped out — so mapping it is what keeps the gender gate armed.
// Ajio ships colour as a variant key like "469525293_black" (or in the URL as
// ".../p/469525293_black"). Pull the human part out; the numeric prefix is a
// style id, not a colour.
function colorFromVariant(colorGroup, url) {
  const raw = String(colorGroup || '') || String(url || '').split('/p/')[1] || '';
  const tail = raw.split('_').slice(1).join(' ').trim();
  if (!tail) return null;
  return tail.replace(/[^a-zA-Z ]+/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

function genderFromSegment(segment) {
  const s = String(segment || '').toLowerCase();
  if (!s) return null;
  if (s.includes('girl')) return 'girls';
  if (s.includes('boy')) return 'boys';
  if (s.includes('women') || s.includes('woman') || s.includes('ladies')) return 'women';
  if (s.includes('men') || s.includes('man')) return 'men';
  if (s.includes('unisex')) return 'unisex';
  return null;
}

/** The discount Ajio states, else the one its own MRP and price give. */
function discountOf(p) {
  const stated = Number(String(p.discountPercent ?? '').replace(/[^0-9.]/g, ''));
  if (stated > 0) return stated;
  const mrp = p.wasPriceData?.value ?? p.mrp, price = p.price?.value ?? p.offerPrice?.value;
  return mrp > 0 && price > 0 && price < mrp ? Math.round(((mrp - price) / mrp) * 100) : null;
}

function mapProduct(p) {
  const v = p.fnlColorVariantData || {};
  return {
    source: 'ajio',
    id: String(p.code || p.id),
    brand: (p.brandName || v.brandName || '').trim(),
    title: (p.name || '').trim(),
    color: colorFromVariant(v.colorGroup, p.url) || p.color || null,
    // Structured facets — Ajio's titles omit brand/gender, so these carry the
    // signal that title text cannot.
    gender: genderFromSegment(p.segmentNameText || p.segmentName),
    articleType: p.brickNameText || p.brickName || null,
    category: {
      segment: p.segmentNameText || p.segmentName || null,
      vertical: p.verticalNameText || p.verticalName || null,
      brick: p.brickNameText || p.brickName || null,
    },
    mrp: p.wasPriceData?.value ?? p.mrp ?? null,
    price: p.price?.value ?? p.offerPrice?.value ?? null,
    currency: 'INR',
    priceAt: new Date().toISOString(), // kept with the answer, so a reused search says how old its prices are
    discountPercent: discountOf(p),
    rating: p.averageRating ? Number(Number(p.averageRating).toFixed(2)) : null,
    ratingCount: p.totalRatingsCount ?? null,
    image: p.imageUrl || (Array.isArray(p.images) && p.images[0]?.url) || null,
    // The search listing carries the whole photoshoot (model1..7) — the only
    // gallery we can see here, since Ajio's PDP refuses us.
    images: (p.extraImages || []).map((m) => m?.images?.find((i) => i.format === 'product')?.url).filter(Boolean),
    url: p.url ? `https://www.ajio.com${p.url}` : null,
    sizes: Array.isArray(p.sizeOptions)
      ? p.sizeOptions.map((s) => s.sizeValue || s.value).filter(Boolean)
      : [],
    inventory: [],
    colourVariants: [],
  };
}

/**
 * A remembered listing, re-found by its product code: Ajio's search returns the
 * exact listing first for a bare code (measured 702517200 -> #1), with today's
 * price. null when it no longer appears.
 */
export async function probeAjioListing(entry) {
  // The style number finds every colourway of the style (465804153 returned
  // _peach before _white), so match the FULL product code, colour included.
  const m = String(entry.url || '').match(/\/p\/((\d+)[A-Za-z0-9_-]*)/);
  if (!m) return null;
  const [, full, num] = m;
  const r = await searchAjio(num, { limit: 20 });
  return (r.candidates || []).find((c) => String(c.url || '').split(/[?#]/)[0].endsWith(`/p/${full}`)) || null;
}

export async function searchAjio(query, opts = {}) {
  return cached(
    cacheKey.search('ajio', `${query}|${opts.limit ?? 40}`),
    TTL.search,
    () => searchAjioLive(query, opts),
    { estBytes: 674_000, skip: (r) => r?.blocked || !r?.candidates?.length },
  );
}

// ── Exact-MRP sweep ─────────────────────────────────────────────
// Ajio's text search ORs its words ("u s polo assn men jeans" returns 4,113
// listings, shirts included), so rank decides what a query reaches. Its facets
// do filter: brand + category ("Men - Jeans", built from the segment and brick
// every listing carries) gives the whole set (1,061 for that jean), and every
// page of it can be read. Ajio has no custom price range, only fixed buckets;
// a twin sells at or below its MRP, so buckets above MRP x (1 + spread) are
// skipped. The matcher keeps the listings at CLIQ's MRP.
const AJIO_BUCKETS = [ // as Ajio names them, with each bucket's lowest price
  ['Below Rs.500', 0], ['Rs.500-1000', 500], ['Rs.1001-1500', 1001], ['Rs.1501-2000', 1501],
  ['Rs.2001-2500', 2001], ['Rs.2501-5000', 2501], ['Above Rs.5000', 5001],
];
const SWEEP_PAGE = 100, SWEEP_MAX_PAGES = Number(process.env.AJIO_SWEEP_MAX_PAGES || 15);
const SWEEP_MRP_SPREAD = Number(process.env.SWEEP_MRP_SPREAD || 0.1);

/** The filtered query: brand, the categories the twin can be in, the price buckets it can sell in. */
export function ajioSweepQuery(query, { brand, categories, mrp }) {
  const buckets = AJIO_BUCKETS.filter(([, low]) => low <= mrp * (1 + SWEEP_MRP_SPREAD));
  const price = buckets.length < AJIO_BUCKETS.length ? buckets.map(([b]) => `:pricerange:${b}`).join('') : '';
  return `${query}:relevance:brand:${brand}${categories.map((c) => `:l1l3nestedcategory:${c}`).join('')}${price}`;
}

export async function sweepAjio(query, { brand, categories, mrp }) {
  const fq = ajioSweepQuery(query, { brand, categories, mrp });
  const byId = new Map();
  let complete = false;
  for (let page = 0; page < SWEEP_MAX_PAGES; page++) {
    const url = `${API}?fields=SITE&currentPage=${page}&pageSize=${SWEEP_PAGE}&format=json&query=${encodeURIComponent(fq)}&sortBy=relevance&platform=Desktop`;
    let r;
    try {
      r = await cached(cacheKey.search('ajio', `${fq}|p${page}`), TTL.search, async () => {
        const data = await fetchJson(url, { headers: HEADERS, retries: 2 });
        return { pages: data.pagination?.totalPages ?? 0, candidates: (data.products || []).map(mapProduct) };
      }, { estBytes: 350_000 });
    } catch {
      break;
    }
    for (const c of r.candidates) byId.set(c.id, c);
    if (page + 1 >= r.pages || !r.candidates.length) { complete = true; break; }
  }
  return { q: `sweep:${fq}`, total: byId.size, candidates: [...byId.values()], fallback: !complete };
}

async function searchAjioLive(query, { limit = 40 } = {}) {
  const url =
    `${API}?fields=SITE&currentPage=0&pageSize=${limit}&format=json` +
    `&query=${encodeURIComponent(query.trim())}&sortBy=relevance&platform=Desktop`;
  try {
    const data = await fetchJson(url, { headers: HEADERS, retries: 2 });
    const products = data.products || [];
    return { total: data.pagination?.totalCount ?? products.length, candidates: products.slice(0, limit).map(mapProduct) };
  } catch (err) {
    if (err.status === 403) {
      return { blocked: true, reason: 'blocked', total: 0, candidates: [] };
    }
    return { error: reasonOf(err, 'ajio search'), total: 0, candidates: [] };
  }
}

/**
 * Product-detail enrichment.
 *
 * `/api/p/{code}` and the PDP HTML are refused by the same edge deny that stops
 * search (see the module header — search does NOT return 200 from a blocked IP,
 * whatever its reputation). So unlike CLIQ and Myntra there is no detail tier
 * here without a working SCRAPE_PROXY, and
 * we say so explicitly rather than silently returning empty specs — the report
 * renders those cells as "not available" instead of implying a real difference.
 */
/**
 * Ajio's size chart, in the canonical cross-platform shape.
 *
 * Checked against a live product page (MAX polo, code 460942193001),
 * fetched from a real browser session — the earlier shape-tolerant guesser it
 * replaces was written blind while the endpoint was unreachable.
 *
 * The chart is NOT a normal field: `fnlColorVariantData.sizeGuideDesktop` is a
 * JSON *string* that must be parsed a second time. Inside it:
 *
 *   sizechart[] → { measurementType: "Garment Measurement" | "Body …",
 *                   gender, brickName, brandName, howToMeasureImage1Url,
 *                   brickBrandSizes[] → { sizeName,
 *                     sizeChartAttributes[] → { attributeName: "Chest_attribute",
 *                                               attributeValue:        "36",     // inches
 *                                               convertedAttributeValue: "91.44" // cm
 *                                             } } }
 *
 * Both units come for free, so no conversion is invented here.
 */
const AJIO_LABEL_ATTRS = /^(Universal Size|Brand Size)( Format)?$/i;

function extractSizeGuide(data) {
  const raw = data?.fnlColorVariantData?.sizeGuideDesktop;
  if (typeof raw !== 'string' || !raw.includes('sizechart')) return null;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return null; }

  const table = [];
  const dimensions = [];
  const units = new Set();
  let imageUrl = null;

  for (const group of parsed?.sizechart || []) {
    // "Garment Measurement" vs a body chart — the basis the comparison needs so
    // a to-fit number is never scored against a garment one.
    const basisOf = /body/i.test(group?.measurementType || '') ? 'body' : 'garment';
    imageUrl = imageUrl || group?.howToMeasureImage1Url || null;

    for (const row of group?.brickBrandSizes || []) {
      const size = String(row?.sizeName ?? '').trim();
      if (!size) continue;
      const measurements = {};
      const basis = {};
      let brandSize = null;

      for (const attr of row?.sizeChartAttributes || []) {
        const name = String(attr?.attributeName ?? '').replace(/_attribute$/i, '').trim();
        if (!name) continue;
        // Size LABELS ride in the same array as measurements; they are not axes.
        if (AJIO_LABEL_ATTRS.test(name)) {
          if (/^brand size$/i.test(name)) brandSize = String(attr.attributeValue ?? '').trim() || null;
          continue;
        }
        const inch = parseMeasurement(attr?.attributeValue, 'inch');
        const cm = parseMeasurement(attr?.convertedAttributeValue, 'cm');
        if (!inch && !cm) continue;
        measurements[name] = {
          ...(inch ? { inch: inch.value, ...(inch.lo !== inch.hi ? { inchRange: [inch.lo, inch.hi] } : {}) } : {}),
          ...(cm ? { cm: cm.value, ...(cm.lo !== cm.hi ? { cmRange: [cm.lo, cm.hi] } : {}) } : {}),
        };
        basis[name] = basisOf;
        if (inch) units.add('inch');
        if (cm) units.add('cm');
        if (!dimensions.includes(name)) dimensions.push(name);
      }

      if (!Object.keys(measurements).length) continue;
      table.push({ size, brandSize: brandSize || size, available: null, measurements, basis });
    }
  }

  if (!table.length && !imageUrl) return null;
  return { imageUrl, dimensions, table, units: [...units], rows: table.length };
}

export async function fetchAjioDetail(product) {
  const code = product?.id;
  if (!code) return fetchAjioDetailLive(product);
  // Register demand for this brand+category chart. Charts are shared across a
  // whole brand line, so the harvester fetches ONE and every sibling product
  // gets it — including when the PDP itself is refused.
  wantChart(product.brand, product.articleType || product.category?.brick);
  return cached(
    cacheKey.pdp('ajio', code),
    TTL.pdp,
    () => fetchAjioDetailLive(product),
    { estBytes: 60_000, skip: (d) => !d?.available },
  );
}

// ── PDP refusal breaker ────────────────────────────────────
// From a network Ajio's bot wall refuses, EVERY PDP call is a 403 (a 160-
// product A/B measured ~500 PDP calls, all refused, ~0.4 s each — repeated for
// every candidate in every matching round). Refusals do not recover by
// retrying, so after BREAKER_TRIP straight refusals stop asking, and let a
// single probe through every BREAKER_PROBE_MS: if Ajio starts answering again
// (a residential proxy, another network), details come back on their own.
const BREAKER_TRIP = 3;
const BREAKER_PROBE_MS = Number(process.env.AJIO_PDP_PROBE_MS || 10 * 60 * 1000);
const breaker = { refusals: 0, openUntil: 0, skipped: 0 };
export const ajioPdpBreaker = () => ({ ...breaker, open: breaker.refusals >= BREAKER_TRIP && Date.now() < breaker.openUntil });

async function fetchAjioDetailLive(product) {
  const code = product?.id;
  if (!code) return { available: false, reason: 'no_product_page' };
  if (!ajioBrowserEnabled() && breaker.refusals >= BREAKER_TRIP) {
    if (Date.now() < breaker.openUntil) { breaker.skipped++; return { available: false, reason: 'blocked' }; }
    breaker.openUntil = Date.now() + BREAKER_PROBE_MS; // this call is the probe; the rest wait for it
  }
  try {
    let data;
    if (ajioBrowserEnabled()) {
      // The PDP API only answers requests originating INSIDE a real page — see
      // ajio-session.mjs for the measurements. Seed the page on this product's
      // own PDP so the first call warms and reads in one navigation.
      data = await ajioPdpFetch(code, product.url);
      if (!data) return { available: false, reason: 'page_not_read' };
    } else {
      data = await fetchJson(`${API.replace('/search', '')}/p/${code}?fields=SITE`, {
        headers: HEADERS,
        retries: 1,
      });
    }
    breaker.refusals = 0; breaker.openUntil = 0;
    // Ajio ships a FLAT feature list — [{ name, featureValues: [{ value }] }] —
    // while `classifications` (older shape) nests them under groups. Handle
    // both: reading only the grouped shape silently produced empty specs.
    const feature = {};
    const addFeature = (f) => {
      const k = f?.name || f?.code;
      const v = Array.isArray(f?.featureValues)
        ? f.featureValues.map((x) => x.value).filter(Boolean).join(', ')
        : f?.value;
      if (k && v) feature[k] = v;
    };
    for (const f of data.featureData || []) addFeature(f);
    for (const g of data.classifications || []) for (const f of g.features || []) addFeature(f);
    const images = Array.isArray(data.images) ? data.images.filter((i) => i.format === 'product').length : 0;
    return {
      available: true,
      // Ajio usually leaves `description` empty and puts the marketing prose in
      // an "Additional Information" feature instead — without this fallback the
      // description signal and content-quality row read as zero for every Ajio
      // product that in fact has copy.
      description:
        data.description ||
        feature['Additional Information 1'] ||
        feature['Additional Information'] ||
        null,
      // Verified against a live PDP: the chart hides in
      // fnlColorVariantData.sizeGuideDesktop as a JSON *string*.
      sizeGuide: extractSizeGuide(data),
      attributes: feature,
      countryOfOrigin: data.countryOfOrigin || feature['Country of Origin'] || null,
      imageCount: images || (Array.isArray(data.images) ? data.images.length : 0),
      videoAvailable: false,
      inStock: data.stock?.stockLevelStatus !== 'outOfStock',
      offers: (data.potentialPromotions || []).map((o) => o.description || o.title).filter(Boolean),
      returnPolicy: data.returnPolicy || null,
      seller: data.sellerName || null,
    };
  } catch (err) {
    if (err.status === 403) {
      if (++breaker.refusals === BREAKER_TRIP) breaker.openUntil = Date.now() + BREAKER_PROBE_MS;
      return { available: false, reason: 'blocked' };
    }
    return { available: false, reason: reasonOf(err, 'ajio page') };
  }
}
