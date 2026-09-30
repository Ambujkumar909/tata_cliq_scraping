/**
 * Audit layer: the queue of highly doubtful pairs, and the verdicts that
 * resolve them (and teach the matcher — see matching/verdicts.mjs).
 */
import { store } from '../store.mjs';
import { getVerdict, recordVerdict, listVerdicts, learnedThresholds } from '../matching/verdicts.mjs';
import { rememberDitto, forgetDitto } from '../matching/registry.mjs';

const PLATFORMS = { myntra: 'Myntra', ajio: 'Ajio' };

function queue() {
  const items = [];
  for (const [id, cmp] of store.comparisons) {
    for (const [platform, m] of Object.entries(cmp?.competitors || {})) {
      if (m?.status !== 'matched' || m.verification?.level !== 'review' || !m.product?.id) continue;
      if (getVerdict(id, platform, m.product.id)) continue;
      items.push({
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
    : { status: 'no_match', rejectedBy: 'human_rejected', query: m.query, scanned: m.scanned,
        nearest: { brand: m.product.brand, title: m.product.title, price: m.product.price, mrp: m.product.mrp,
          url: m.product.url, image: m.product.image, garmentScore: m.verification?.score ?? null } };
  store.setComparison(cliqId, { ...cmp, competitors: { ...cmp.competitors, [platform]: next } });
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
      return reply.code(404).send({ error: 'pair_not_found', message: 'No matched pair to review for this product and platform.' });
    }
    try {
      const v = await recordVerdict({
        cliqId, platform, verdict,
        candidateId: m.product.id,
        garmentScore: m.verification?.score ?? null,
        labelConflict: m.verification?.labelConflict ?? false,
        candidate: { title: m.product.title, url: m.product.url, image: m.product.image },
        by: req.headers['x-pricelens-user'] || null,
      });
      // SAME makes the pair permanent; DIFFERENT removes any remembered match.
      if (verdict === 'same') await rememberDitto(cliqId, platform, m.product, m.verification, { human: true });
      else await forgetDitto(cliqId, platform);
      applyToSaved(cliqId, platform, verdict);
      return { ok: true, verdict: v, thresholds: learnedThresholds(), remaining: queue().length };
    } catch (err) {
      return reply.code(err.status || 500).send({ error: 'verdict_failed', message: err.message });
    }
  });

  fastify.get('/review/verdicts', async () => ({ verdicts: listVerdicts(), thresholds: learnedThresholds() }));
}
