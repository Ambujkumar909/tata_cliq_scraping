/**
 * Audit layer: the queue of highly doubtful pairs, and the verdicts that
 * resolve them (and teach the matcher — see matching/verdicts.mjs).
 */
import { store } from '../store.mjs';
import { getVerdict, recordVerdict, listVerdicts, learnedThresholds, listingKey } from '../matching/verdicts.mjs';
import { rememberDitto, forgetDitto } from '../matching/registry.mjs';
import { summarize } from '../matching/proof.mjs';
import { inScope } from '../auth/scope.mjs';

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
      if (m?.status !== 'matched' || m.verification?.level !== 'review' || !m.product?.id) continue;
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

export default async function reviewRoutes(fastify) {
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
          by: req.user?.email ?? null,
        });
        if (id === cliqId) v = rec;
        // SAME makes the pair permanent; DIFFERENT removes any remembered match.
        if (verdict === 'same') await rememberDitto(id, platform, p.product, p.verification, { human: true, photo: cmp.anchor?.image });
        else await forgetDitto(id, platform);
        applyToSaved(id, platform, verdict);
      }
      return { ok: true, verdict: v, applied: ids.size, thresholds: learnedThresholds(), remaining: queue().length };
    } catch (err) {
      req.log.error({ err }, 'a review decision could not be saved');
      return reply.code(err.status || 500).send({ error: 'verdict_failed', message: err.status === 400 ? 'Choose Same or Different for one of the listed pairs.' : 'Your decision could not be saved. Try again.' });
    }
  });

  fastify.get('/review/verdicts', async () => ({ verdicts: listVerdicts(), thresholds: learnedThresholds() }));
}
