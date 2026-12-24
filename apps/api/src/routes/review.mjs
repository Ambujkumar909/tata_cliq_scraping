/**
 * Audit layer: the queue of highly doubtful pairs, and the verdicts that
 * resolve them (and teach the matcher — see matching/verdicts.mjs).
 */
import { store } from '../store.mjs';
import { getVerdict, recordVerdict, listVerdicts, learnedThresholds, listingKey } from '../matching/verdicts.mjs';
import { rememberDitto, forgetDitto } from '../matching/registry.mjs';
import { needsReview, summarize } from '../matching/proof.mjs';
import { inScope } from '../auth/scope.mjs';
import { currentUser } from '../auth/context.mjs';
import { chooseSource } from '../matching/supplied.mjs';
import { decide } from '../matching/decisions.mjs';
import { chartConflicts, missingCharts } from '../matching/chart-store.mjs';
import { chartIsMissing } from '../matching/brand-charts.mjs';

const PLATFORMS = { myntra: 'Myntra', ajio: 'Ajio' };

// One CLIQ style is often several listings (one per size) sharing the same
// photos, so the engine lands on the same candidate for each. A reviewer sees
// that pair once; the verdict is applied to every sibling.
const pairKey = (cmp, platform, m) => `${platform}|${listingKey(platform, m.product)}|${cmp.anchor?.image}`;
function siblingsOf(cliqId, platform) {
  const cmp = store.getComparison(cliqId), m = cmp?.competitors?.[platform];
  if (!m?.product?.id) return [];
  const key = pairKey(cmp, platform, m), out = [];
  for (const [id, c] of store.comparisons) {
    if (!inScope(c?.anchor)) continue;
    const x = c?.competitors?.[platform];
    if (x?.status === 'matched' && x.product?.id && x.verification?.level !== 'human' && pairKey(c, platform, x) === key) out.push(id);
  }
  return out;
}

function queue() {
  const items = [], seen = new Map();
  for (const [id, cmp] of store.comparisons) {
    if (!inScope(cmp?.anchor)) continue;
    for (const [platform, m] of Object.entries(cmp?.competitors || {})) {
      // Also a pair whose photos could not be compared: nothing counted as
      // waiting for a person may be missing from the list they work through.
      if (!needsReview(m) || !m.product?.id) continue;
      if (getVerdict(id, platform, m.product, cmp.anchor?.image)) continue;
      const dup = seen.get(pairKey(cmp, platform, m));
      if (dup) { dup.listings++; continue; }
      items.push({
        listings: 1,
        cliqId: id,
        platform,
        platformLabel: PLATFORMS[platform] || platform,
        garmentScore: m.verification.score ?? null,
        threshold: m.verification.threshold ?? null,
        photosCompared: m.verification?.level === 'review',
        labelConflict: Boolean(m.verification.labelConflict),
        anchor: {
          brand: cmp.anchor?.brand, title: cmp.anchor?.title, image: cmp.anchor?.image,
          images: (cmp.anchor?.images || []).slice(0, 6), url: cmp.anchor?.url,
          mrp: cmp.anchor?.mrp, price: cmp.anchor?.price, color: cmp.anchor?.color,
        },
        candidate: {
          id: m.product.id, brand: m.product.brand, title: m.product.title, image: m.product.image,
          url: m.product.url, mrp: m.product.mrp, price: m.product.price, color: m.product.color,
        },
        matchedAt: cmp.matchedAt,
      });
      seen.set(pairKey(cmp, platform, m), items[items.length - 1]);
    }
  }
  // Closest calls first — they are the ones a verdict teaches the most from.
  return items.sort((a, b) => (b.garmentScore ?? 0) - (a.garmentScore ?? 0));
}

/** Apply a verdict to the saved comparison so the report reflects it immediately. */
function applyToSaved(cliqId, platform, verdict) {
  const cmp = store.getComparison(cliqId);
  const m = cmp?.competitors?.[platform];
  if (!m || m.status !== 'matched') return;
  const next = verdict === 'same'
    ? { ...m, matchType: 'DITTO SKU', verification: { ...m.verification, level: 'human' },
        why: ['Confirmed same product by a reviewer', ...(m.why || [])] }
    : { status: 'no_match', rejectedBy: 'human_rejected', query: m.query, scanned: m.scanned, timing: m.timing,
        nearest: { brand: m.product.brand, title: m.product.title, price: m.product.price, mrp: m.product.mrp,
          url: m.product.url, image: m.product.image, garmentScore: m.verification?.score ?? null } };
  const competitors = { ...cmp.competitors, [platform]: next };
  store.setComparison(cliqId, { ...cmp, competitors, summary: summarize(cmp.anchor?.price, competitors) });
}

/** A reviewer's decision on a pair, for every size of the style that shows the same pair. */
async function saveVerdict(cliqId, platform, verdict, by) {
  let v = null;
  const ids = new Set([cliqId, ...siblingsOf(cliqId, platform)]);
  for (const id of ids) {
    const cmp = store.getComparison(id), p = cmp.competitors[platform];
    const aM = cmp.anchor?.mrp, cM = p.product.mrp;
    const rec = await recordVerdict({
      cliqId: id, platform, verdict,
      candidateId: p.product.id,
      garmentScore: p.verification?.score ?? null,
      labelConflict: p.verification?.labelConflict ?? false,
      proof: { level: p.verification?.level ?? null, via: p.verification?.via ?? null, mrpGap: aM && cM ? Math.abs(aM - cM) / Math.max(aM, cM) : 0, dE: p.verification?.dE ?? null },
      candidate: { title: p.product.title, url: p.product.url, image: p.product.image },
      photo: cmp.anchor?.image ?? null,
      by,
    });
    if (id === cliqId) v = rec;
    // SAME makes the pair permanent; DIFFERENT removes any remembered match.
    if (verdict === 'same') await rememberDitto(id, platform, p.product, p.verification, { human: true, photo: cmp.anchor?.image });
    else await forgetDitto(id, platform);
    applyToSaved(id, platform, verdict);
  }
  return { verdict: v, applied: ids.size };
}

const say = (v) => (v === true ? 'In stock' : v === false ? 'Out of stock' : Array.isArray(v) ? v.join(', ') : typeof v === 'number' ? v.toLocaleString('en-IN') : String(v));
const face = (p) => p && { brand: p.brand ?? null, title: p.title ?? null, image: p.image ?? null, images: (p.images || []).slice(0, 6), url: p.url ?? null, mrp: p.mrp ?? null, price: p.price ?? null, color: p.color ?? null };

/**
 * Everything that waits for a person, as one list. Each item says what is in
 * question, shows the product, and lists the only answers it takes.
 *
 *   match     is this the same product?             same | different
 *   conflict  two sources differ on one value       the source to use
 *   chart     saved charts disagree                 the chart to use
 *             or no route gives a chart             none_needed (or paste one at POST /size-charts)
 */
function reviewItems() {
  const out = queue().map((i) => ({ id: `match|${i.platform}|${i.cliqId}`, kind: 'match', note: i.photosCompared ? null : 'The photos could not be compared automatically.', question: `Is this ${i.platformLabel} listing the same product?`, products: i.listings,
    product: { cliqId: i.cliqId, ...i.anchor }, other: { platform: i.platform, ...i.candidate, images: [] }, answers: [{ value: 'same', label: 'Same product' }, { value: 'different', label: 'Different product' }] }));
  const seen = new Map();
  for (const c of store.visibleComparisons()) for (const x of c.competitors?.ajio?.conflicts ?? []) {
    const id = `conflict|${listingKey('ajio', c.competitors.ajio.product)}|${x.field}`;
    if (seen.has(id)) { seen.get(id).products++; continue; }
    const item = { id, kind: 'conflict', field: x.field, question: `Which ${x.label.toLowerCase()} is right for this Ajio listing?`, products: 1, product: { cliqId: c.anchor.id, ...face(c.anchor) }, other: { platform: 'ajio', ...face(c.competitors.ajio.product) },
      answers: x.values.map((v) => ({ value: v.source, label: `${say(v.value)}, from ${v.source}`, readAt: v.at ?? null })) };
    seen.set(id, item);
    out.push(item);
  }
  const inView = (g) => inScope({ brand: g.brand, garment: g.category, title: '' });
  const what = (g) => [g.brand, g.gender, g.category, g.fit && `${g.fit} fit`].filter(Boolean).join(', ');
  for (const g of chartConflicts('ajio').filter(inView)) {
    out.push({ id: `pick|ajio|${g.key}`, kind: 'chart', issue: 'charts_disagree', question: `Two size charts for ${what(g)} disagree. Which one is right?`, products: null, group: { brand: g.brand, gender: g.gender, category: g.category, fit: g.fit }, product: null, other: null,
      answers: g.charts.map((c) => ({ value: c.id, label: `${c.via === 'brand_file' ? "From the brand's file" : 'Copied from the product page'}, sizes ${c.sizes.join(', ')}`, url: c.url, readAt: c.at })) });
  }
  const mine = [...store.comparisons.values()].filter((c) => c?.anchor?.id && inScope(c.anchor));
  for (const g of missingCharts(mine, { limit: Infinity, stillMissing: chartIsMissing }).items) {
    const a = store.getComparison(g.example.cliqId)?.anchor;
    out.push({ id: `chart|${g.key}`, kind: 'chart', issue: 'chart_missing', question: `No size chart was found for ${what(g)}. Add one, or say it is not needed.`, products: g.products, group: { brand: g.brand, gender: g.gender, category: g.category, fit: g.fit },
      product: { cliqId: g.example.cliqId, ...face(a) }, other: { platform: 'ajio', title: g.example.title, url: g.example.url, image: g.example.image, images: [] }, answers: [{ value: 'none_needed', label: 'Not needed' }] });
  }
  return out;
}

export default async function reviewRoutes(fastify) {
  fastify.get('/review/items', async (req) => {
    const all = reviewItems(), kind = ['match', 'conflict', 'chart'].includes(req.query.kind) ? req.query.kind : null;
    const items = kind ? all.filter((i) => i.kind === kind) : all;
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50)), page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    return { total: all.length, counts: Object.fromEntries(['match', 'conflict', 'chart'].map((k) => [k, all.filter((i) => i.kind === k).length])), page, pageSize, totalPages: Math.ceil(items.length / pageSize) || 1, items: items.slice((page - 1) * pageSize, page * pageSize) };
  });

  /** One answer to one item, of any kind. */
  fastify.post('/review/items/answer', async (req, reply) => {
    const { id, answer } = req.body || {};
    const item = reviewItems().find((i) => i.id === id);
    if (!item) return reply.code(404).send({ error: 'item_not_found', message: 'That item is no longer waiting for review.' });
    if (!item.answers.some((a) => a.value === answer)) return reply.code(400).send({ error: 'bad_answer', message: 'Choose one of the listed answers.' });
    const by = currentUser()?.name ?? null, platform = String(id).split('|')[1];
    try {
      if (item.kind === 'match') await saveVerdict(item.product.cliqId, platform, answer, req.user?.email ?? null);
      else if (item.kind === 'conflict') await chooseSource(platform, item.field, answer, by);
      else await decide(id, answer, by);
    } catch (err) {
      req.log.error({ err }, 'a review answer could not be saved');
      return reply.code(500).send({ error: 'answer_failed', message: 'Your answer could not be saved. Try again.' });
    }
    return { ok: true, id, remaining: reviewItems().length };
  });

  fastify.get('/review', async () => {
    const items = queue();
    return { total: items.length, items, thresholds: learnedThresholds() };
  });

  fastify.post('/review/verdict', async (req, reply) => {
    const { cliqId, platform, verdict } = req.body || {};
    const m = store.getComparison(cliqId)?.competitors?.[platform];
    if (!m || m.status !== 'matched' || !m.product?.id) {
      return reply.code(404).send({ error: 'pair_not_found', message: 'That pair is no longer waiting for review.' });
    }
    try {
      const { verdict: v, applied } = await saveVerdict(cliqId, platform, verdict, req.user?.email ?? null);
      return { ok: true, verdict: v, applied, thresholds: learnedThresholds(), remaining: queue().length };
    } catch (err) {
      req.log.error({ err }, 'a review decision could not be saved');
      return reply.code(err.status || 500).send({ error: 'verdict_failed', message: err.status === 400 ? 'Choose Same or Different for one of the listed pairs.' : 'Your decision could not be saved. Try again.' });
    }
  });

  fastify.get('/review/verdicts', async () => ({ verdicts: listVerdicts(), thresholds: learnedThresholds() }));
}
