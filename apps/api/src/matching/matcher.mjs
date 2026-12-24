/**
 * Anchored matching engine (v5) — layered retrieval → gates → evidence.
 *
 * v5 changes only how the anchor's gender is resolved (read from the PDP, never
 * inferred from a category code — see enrichAnchor); the evidence model itself
 * is unchanged v4.
 *
 *   Layer 1  RETRIEVAL   Union several complementary queries per source, then
 *                        rely on the structured facets each platform publishes
 *                        (gender segment, article type) rather than title text.
 *   Layer 2  HARD GATES  brand · gender-class · garment. Only contradictions
 *                        that prove a different product reject here.
 *   Layer 3  EVIDENCE    Cheap scoring ranks every survivor; the top few
 *                        FINALISTS get PDP + image enrichment and are rescored
 *                        on full evidence (MRP, specs, title, description,
 *                        image). Enriching only finalists is what keeps this
 *                        affordable — a PDP fetch per candidate would cost
 *                        roughly 100x the network round-trips.
 *
 * v3 gated on brand AND gender AND garment AND exact-MRP AND fit AND pattern,
 * which rejected ~50% of real matches. See evidence.mjs for that rationale.
 *
 * Tata CLiQ is always the anchor; competitors are matched against it.
 */
import { searchMyntra, fetchMyntraDetail, probeMyntraListing, sweepMyntra } from '../sources/myntra.mjs';
import { searchAjio, fetchAjioDetail, probeAjioListing, sweepAjio } from '../sources/ajio.mjs';
import { getRegistry, rememberDitto, recentNoDitto, rememberNoDitto, forgetNoDitto, noteAcross } from './registry.mjs';
import { fetchCliqDetail } from '../sources/tatacliq.mjs';
import { sizeChartOf } from './chart-store.mjs';
import {
  buildQueries, guideQueries, detectGender, detectGarment, stripBrand, normalizeText, genderCompatible, genderSpecificity,
} from '../lib/normalize.mjs';
import { hardGates, cheapEvidence, fullEvidence, classify, explain } from './evidence.mjs';
import { fetchImageSignature, regionForGarment, hamming, imageSimilarity } from '../lib/imagesim.mjs';
import { canonicalAttributes, contentQuality } from '../lib/attributes.mjs';
import { isProven, summarize } from './proof.mjs';
import { anchorGallery, garmentScore, garmentScoreFrames, garmentVector, isObject, sharedPhotos, sharedProductPhotos } from '../lib/garmentsim.mjs';
import { modelMatch, otherShade } from './objects.mjs';
import { getVerdict, learnedThresholds, listingKey } from './verdicts.mjs';
import { reasonOf } from '../lib/reasons.mjs';

const SOURCES = {
  myntra: { search: searchMyntra, detail: fetchMyntraDetail, probe: probeMyntraListing },
  ajio: { search: searchAjio, detail: fetchAjioDetail, probe: probeAjioListing },
};

// How many top-ranked candidates get the expensive PDP + image treatment.
// A batch of MAX_ENRICH is evaluated in PARALLEL (wall-clock = one round-trip);
// a second batch fires only if the first was entirely rejected (wrong
// colourway etc.), bounded by MAX_SCAN in total.
const MAX_ENRICH = 5;
const MAX_SCAN = 10;
// Δe a colour-FAMILY conflict must beat to survive. Deliberately far stricter
// than COLOR_CONFIRM (15): at 15 the engine "confirmed" grey against blue.
const CONFLICT_PROOF_DE = 8;
// Strict-SKU surfacing rules, both measured on a 220-decision live audit:
//   · PARTIAL-tier matches were only 44% right (EXACT/CLOSE: 98%), so strict
//     mode refuses to present them as matches at all.
//   · Requiring MRP within 6% removed most remaining false positives while
//     sacrificing ZERO audited true positives (the verified Louis Philippe
//     same-SKU pair sits at 5.0%, inside the bound).
//   · Cutoff 0.70, not the CLOSE boundary 0.72: with the MRP rule active the
//     audit's 0.70–0.75 bucket is 100% correct (5/5) while 0.65–0.70 drops to
//     67% — and 0.70 keeps the verified Louis Philippe pair (score ≈ 0.71).
const STRICT_MIN_TIER = 0.70;
const STRICT_MRP_TOLERANCE = 0.06;
// Runner-up within this score delta of the winner = statistically a tie.
const AMBIGUITY_DELTA = 0.04;
// ...but a tie only matters when the tied candidates disagree on PRICE.
const AMBIGUITY_PRICE_TIE = 0.02;
// ...and is broken when the winner's image evidence clearly dominates.
const IMAGE_DOMINANCE = 0.12;
// Garment identity is checked on at most this many viable candidates, best
// first, stopping at the first verified ditto. Each check costs one garment
// parse (~0.8s CPU) unless the image is already cached.
// A fixed cap: raise it if an audit shows real pairs ranked lower.
const GARMENT_TOP = 4;
// A candidate whose hero lands in the doubtful band gets its other listing
// frames checked too (same thresholds): up to this many. 0 disables.
// Measured (replay, 160 products, registry on): +7 dittos, 0 new look-alikes,
// with frame-only matches held to FRAME_VERIFY_MIN below. 0 disables.
const CAND_FRAMES = Number(process.env.CAND_FRAMES ?? 4);
// A match found only through the candidate's OTHER frames must clear the
// registry admission bar to auto-verify: any frame of a similar plain garment
// can score high. Replay on 160 products at the plain gate: +10 dittos but +5
// look-alikes (all plain trousers/tees, shape 0.92-0.94 or dE > 6).
const FRAME_VERIFY_MIN = Number(process.env.FRAME_VERIFY_MIN || 0.95);
// MATCH_TRACE=1: one JSON line per funnel stage on stderr (pool, gates, what was
// garment-checked, photo-sweep ranks), for diagnosing why a known ditto was
// missed. Off by default.
const trace = process.env.MATCH_TRACE ? (o) => console.error(`TRACE ${JSON.stringify(o)}`) : null;
const failedGates = (g) => Object.entries(g.reasons || {}).filter(([, r]) => r?.ok === false).map(([k]) => k);
// Refresh lane: a product with a remembered ditto first re-checks just that
// listing (live price, same garment check) and skips search when it proves;
// otherwise the full discovery below runs as if nothing were remembered.
const REFRESH_LANE = process.env.REFRESH_LANE !== 'false';
// Text-gate rescue: how many garment/fit-gate rejects get a pixel check when
// nothing else proved a ditto. 13% of the labelled dittos (21 of 157) are
// worded so differently that a text gate refuses them, and such a title also
// ranks low, so the most photo-alike at CLIQ's own MRP are checked as well.
const GATE_RESCUE_N = Number(process.env.GATE_RESCUE_N || 6);
const GATE_RESCUE_PHOTO_N = Number(process.env.GATE_RESCUE_PHOTO_N ?? 6);
// Photo prefilter: a candidate whose cheap photo similarity (colour +
// structure, already computed) is below this is never parsed by the garment
// model. Measured on 132 eye-confirmed dittos: the lowest scored 0.327, while
// 35% of the non-dittos the pipeline examined scored under 0.30. 0.28 keeps a
// margin below every known ditto. 0 disables it.
const PHOTO_PREFILTER = Number(process.env.PHOTO_PREFILTER ?? 0.28);
const photoPasses = (score) => score == null || score >= PHOTO_PREFILTER;
// Lazy detail: the ditto decision (garment shape + colour + photo) never reads
// the competitor PDP, and a Myntra PDP is a full HTML page (~450 KB) behind the
// rate limiter. Candidates are judged on listing + photos; only the final match
// fetches its PDP (specs, size chart for the report). LAZY_DETAIL=false restores
// fetching every candidate's PDP.
const LAZY_DETAIL = process.env.LAZY_DETAIL !== 'false';
const DEFERRED = { available: false, reason: 'not_checked' };
// Photo sweep: when nothing is proven, how many further gate survivors (by
// text rank) get a cheap photo fingerprint, and how many of the most
// photo-alike then get the full check. Same-brand line-ups of 100+ black
// sweatshirts or navy Nehru jackets put true dittos at text rank 19–26.
const PHOTO_SWEEP_N = Number(process.env.PHOTO_SWEEP_N || 40);
// Deep search: when nothing is proven after the normal rounds, re-ask the
// shared queries twice as deep (Myntra 200 / 3 HTML sorts, Ajio 100). Traced
// on 160 products: 7 of the missed dittos were never in any result, at ranks
// 38–82 of the full list. Only unproven products pay for it.
const DEEP_SEARCH = process.env.DEEP_SEARCH !== 'false';
const DEEP_OPTS = { myntra: { limit: 200, pages: 2 }, ajio: { limit: 100 } };
// Exact-MRP sweep: replaces the deep search wherever CLIQ's MRP is known. Deep
// search read further down the same ranking; the sweep reads EVERY listing of
// the brand and type near CLIQ's MRP, whatever its rank (sweepMyntra/sweepAjio).
const MRP_SWEEP = process.env.MRP_SWEEP !== 'false';

const mostCommon = (xs) => { const n = new Map(); for (const x of xs) n.set(x, (n.get(x) || 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; };
/** Ajio's filters name the brand and categories as Ajio spells them: read them off this search's own listings of the same brand, gender and type. */
function sweepPlatform(sourceName, anchor, query, pool, { patient = false } = {}) {
  if (sourceName === 'myntra') return sweepMyntra(query, anchor.mrp, { patient });
  const same = pool.map((c) => ({ c, r: hardGates(anchor, c).reasons })).filter(({ r }) => r.brand.ok && r.gender.ok && r.garment.ok).map(({ c }) => c);
  const brand = mostCommon(same.map((c) => c.brand).filter(Boolean));
  const categories = [...new Set(same.map((c) => c.category?.segment && c.category?.brick && `${c.category.segment} - ${c.category.brick}`).filter(Boolean))];
  return brand && categories.length ? sweepAjio(query, { brand, categories, mrp: anchor.mrp }) : null;
}
const PHOTO_SWEEP_TOP = Number(process.env.PHOTO_SWEEP_TOP || 5);
// Two shoots of one garment (a model on one site, flat on the other) can look
// less alike than two garments in one pose. When the first few prove nothing,
// this many more at CLIQ's own MRP are checked. Looking at more candidates is
// more chances to be wrong, so these need WIDE_MIN below; what only clears the
// ordinary bar goes to a reviewer.
const PHOTO_SWEEP_MORE = Number(process.env.PHOTO_SWEEP_MORE ?? 15);
// Overruling the text needs near-certain pixels. Every true rescue measured
// sat at 0.943–0.98; the wrong ones at 0.907 (slim vs relaxed plain chinos)
// and 0.9307 (bootcut vs straight jeans, same brand and list price).
const GATE_RESCUE_MIN = Number(process.env.GATE_RESCUE_MIN || 0.94);
// Where the engine looks further than the labelled products were measured with
// (more candidates, more frames), shape alone approves only at the strictest
// bar measured: all audited wrong shape matches sat under it.
const WIDE_MIN = Number(process.env.WIDE_MIN || 0.96);
// The same product carries the same list price on every site. A different one
// (beyond rounding) demands near-certain shape: eye-checked on 71 auto-matched
// styles of a mixed-category file, all 6 wrong shape matches had a different
// MRP and sat under 0.96 (blazers, jeans, a leggings pack), against 1 ditto;
// with the MRP equal, 0 of 17 under 0.96 were wrong. On the 160 labelled
// products this moves 1 of 124 auto dittos to review.
const MRP_SAME = Number(process.env.MRP_SAME || 0.005);
const GARMENT_DITTO_MRP_DIFF = Number(process.env.GARMENT_DITTO_MRP_DIFF || 0.96);
// Below the ditto threshold but at or above this, a pair is too close to call
// and goes to a human; below it, it is a clear "no ditto". Measured on the 80
// hand-labelled products: [0.85, 0.90) held 2 of the 3 dittos the automatic
// gate missed, at ~17% of compared pairs — 35/36 dittos found with the audit.
const AUDIT_MIN = Number(process.env.AUDIT_MIN || 0.85);
// Flat-lay shoe photos defeat the garment parser, so true footwear dittos score
// lower on shape (an audited U.S. Polo sneaker ditto sat at 0.835). Footwear
// only ever goes to REVIEW on this wider band — it never auto-verifies on it.
const AUDIT_MIN_FOOTWEAR = Number(process.env.AUDIT_MIN_FOOTWEAR || 0.80);
// Inside the doubtful band only, a list-price gap this large decides it: the
// audited review items at 20% and 43% were both different products, while
// every audited ditto with a price difference sat at 15% or under. It never
// touches a verified ditto — there a different MRP is a price finding.
const REVIEW_MRP_GAP = Number(process.env.REVIEW_MRP_GAP || 0.20);
// Garment-COLOUR agreement: Δe between the two parsed garments. Shape alone
// cannot tell one polo from the same polo in another colourway (Lacoste
// L.12.12 royal blue vs navy passed shape at 0.93). On the 80 hand-labelled
// products true dittos sit at median Δe 0.4, 90% under 4.4; the colourway
// siblings at 14.1, 19.9 and 61.2.
const GARMENT_DE_MAX = Number(process.env.GARMENT_DE_MAX || 12);
const GARMENT_DE_REJECT = Number(process.env.GARMENT_DE_REJECT || 20);
// A visible colour shift demands stronger shape proof. The one wrong ditto in
// a fresh 80-product check (flared vs straight jeans) and an unprovable one
// both sat at shape 0.91 with Δe 7–8; no hand-labelled ditto was ever
// verified above Δe 6, so this costs no audited recall.
const GARMENT_DE_SHIFT = Number(process.env.GARMENT_DE_SHIFT || 6);
// 0.95, up from 0.93: a Levi's 512 matched another Levi's wash at exactly 0.93
// with Δe 9 and the same MRP. Of the labelled auto pairs past Δe 6 and under
// 0.95, 2 were not dittos and 1 was.
const GARMENT_DITTO_SHIFTED = Number(process.env.GARMENT_DITTO_SHIFTED || 0.95);
// SAME PHOTO: both sites using the identical studio shot is itself proof.
// Two platforms crop and pad the same shot differently, which can hold the
// garment-shape score at 0.87–0.90 on a true ditto. When the whole photo's
// fingerprint (dHash) and the garment's colour BOTH agree near-exactly, it is
// the same shot of the same garment. Limits sit clear of the closest risky
// pairs in the hand-labelled audit: a colourway sibling shot identically
// (fingerprint 4 but Δe 3.0) and plain look-alike trousers (Δe 1.1 but
// fingerprint 9).
const SAME_PHOTO_SHAPE = Number(process.env.SAME_PHOTO_SHAPE || 0.85);
const SAME_PHOTO_DE = Number(process.env.SAME_PHOTO_DE || 1.5);
const SAME_PHOTO_HAMMING = Number(process.env.SAME_PHOTO_HAMMING || 8);

/**
 * Layer 4 — the ditto decision.
 *
 *   human     a reviewer's verdict — binding
 *   verified  garment identity at or above the (self-learned) threshold
 *   review    highly doubtful: just under it — queued for a human
 *   none      clearly not the same garment — reported as no ditto
 *   unchecked nothing could be parsed (models missing, images unreachable) — legacy behaviour, flagged
 */
/**
 * The automatic ditto rule on garment evidence alone: shape at or above the
 * gate (stricter when the colour visibly shifts or the list prices are far
 * apart) AND garment colour within tolerance. No colour evidence never verifies.
 */
const mrpGapOf = (a, c) => (a?.mrp && c?.mrp ? Math.abs(a.mrp - c.mrp) / Math.max(a.mrp, c.mrp) : 0);
export function garmentProves(g, threshold, { mrpGap = 0, floor = 0 } = {}) {
  const { score, dE } = g || {};
  let need = Math.max(threshold, floor);
  if (dE != null && dE > GARMENT_DE_SHIFT) need = Math.max(need, GARMENT_DITTO_SHIFTED);
  if (mrpGap > MRP_SAME) need = Math.max(need, GARMENT_DITTO_MRP_DIFF);
  return { ok: score != null && dE != null && dE <= GARMENT_DE_MAX && score >= need, need };
}

/**
 * The same rule for a shoe or a bag, which is never looser: the limits above,
 * plus colours that agree everywhere on the product, and titles and shops that
 * name no other model or colour. Shape alone separated nothing here (a Nike in
 * another colourway scored 0.95), so without a model number in both titles it
 * must reach WIDE_MIN.
 */
const OBJECT_DE_MAX = Number(process.env.OBJECT_DE_MAX || GARMENT_DE_SHIFT);
const OBJECT_DE_SHADE = Number(process.env.OBJECT_DE_SHADE || 3); // when the shops name different shades
export function objectProves(g, threshold, { mrpGap = 0, floor = 0, model, labelConflict = false, shade = false, footwearWords = false } = {}) {
  const strict = model?.shared?.length && !footwearWords ? 0 : WIDE_MIN;
  const { ok, need } = garmentProves(g, threshold, { mrpGap, floor: Math.max(floor, strict) });
  const doubt = model?.conflict ? 'model' : labelConflict || g?.colours === false || (g?.dE != null && g.dE > (shade ? OBJECT_DE_SHADE : OBJECT_DE_MAX)) ? 'colour' : null;
  return { ok: ok && !doubt && g.colours === true, need, doubt };
}

/** Same studio shot on both sites: garment shape + colour + whole-photo fingerprint all agree. */
// A plain dark garment on white fingerprints like any other in the same pose
// (wide-leg black jeans "matched" a cropped pair at fingerprint 4), so the
// proof also needs the same list price: all 7 audited same-photo dittos had it.
// An equal-MRP look-alike can still pass (one seen, fingerprint 2); a
// finer fingerprint than the 9x8 dHash is the upgrade if it recurs.
function samePhotoProves(g, aSig, cSig, mrpGap = 0) {
  const h = hamming(aSig?.dhash, cSig?.dhash);
  return g?.score != null && g.score >= SAME_PHOTO_SHAPE && g.dE != null && g.dE <= SAME_PHOTO_DE
    && h != null && h <= SAME_PHOTO_HAMMING && !(mrpGap > MRP_SAME);
}

/** The best `textN` by text rank, and the `photoN` most photo-alike among those at the anchor's own list price. */
export function rescueShortlist(ranked, { photo, sameMrp, textN = GATE_RESCUE_N, photoN = GATE_RESCUE_PHOTO_N }) {
  const alike = ranked.filter((x) => sameMrp(x)).sort((a, b) => (photo.get(b) ?? 0) - (photo.get(a) ?? 0)).slice(0, photoN);
  return [...new Set([...ranked.slice(0, textN), ...alike])].filter((x) => photoPasses(photo.get(x) ?? null));
}

async function pickDitto(anchorCtx, sourceName, viable) {
  // A reviewer's SAME on any size of this style (same hero photo) pins it here too.
  const pinned = viable.find((v) => getVerdict(anchorCtx.product.id, sourceName, v.c, anchorCtx.product.image)?.verdict === 'same');
  if (pinned) return { best: pinned, verification: { level: 'human' } };
  const gallery = anchorCtx.garment;
  const th = learnedThresholds();
  // Best text scores, plus the candidates whose PHOTOS look most alike — a
  // ditto with a terse or differently-worded title can rank low on text.
  const byPhoto = [...viable].sort((a, b) => (b.ev.detail?.image?.score ?? 0) - (a.ev.detail?.image?.score ?? 0));
  const candidates = [...new Set([...viable.slice(0, GARMENT_TOP), ...byPhoto.slice(0, 2)])];
  const shortlist = candidates.filter((v) => photoPasses(v.ev.detail?.image?.score));
  // Every candidate is visibly a different photo: that is a checked "no ditto",
  // not an unchecked one (which would be surfaced as a match).
  if (!shortlist.length) return { best: viable[0], verification: { level: 'none', via: 'photo_prefilter' } };
  // Start every download now; the loop below then mostly waits on the model,
  // not the network. Candidates the loop never reaches are simply cached.
  for (const v of shortlist) garmentVector(v.c.image, gallery.region);
  if (isObject(gallery.region)) return pickObject(anchorCtx, shortlist, th);
  let top = null;
  for (const v of shortlist) {
    const labelConflict = Boolean(v.g.colorConflict);
    const threshold = labelConflict ? th.conflict : th.agree;
    let g = await garmentScore(gallery, v.c.image, threshold);
    // The hero's own proofs come first: extra frames are only for a hero that
    // proves nothing (a same-photo hero must not be traded for a frame score).
    const heroSamePhoto = g && samePhotoProves({ score: g.score, dE: g.dE }, anchorCtx.imageSig, v.candCtx?.imageSig, mrpGapOf(anchorCtx.product, v.c));
    let frames = null; // the candidate's other photos, once they have been read
    if (CAND_FRAMES && g && !heroSamePhoto && g.score >= AUDIT_MIN_FOOTWEAR && g.score < threshold) {
      const hero = String(v.c.image).replace(/^https?:/, '');
      const others = (v.c.images || []).filter((u) => String(u).replace(/^https?:/, '') !== hero).slice(0, CAND_FRAMES);
      frames = others;
      const more = others.length ? await garmentScoreFrames(gallery, others, threshold) : null;
      if (more && more.score > g.score) g = { score: more.score, dE: more.dE, frame: more.frame };
    }
    const score = g?.score ?? null, dE = g?.dE ?? null;
    v.garment = { score, dE, labelConflict, threshold, ...(g?.frame ? { frame: g.frame } : {}) };
    // Same shape in a different colour is a colourway sibling: keep looking —
    // the right colourway is often the next candidate. No colour evidence at
    // all (flat-lay shoes the parser cannot cut out) never auto-verifies: all
    // 10 such audited pairs were different products, one of them a Nike at
    // 0.93 on shape with the swoosh in another colour.
    const viaFrame = Boolean(v.garment.frame);
    const { ok, need } = garmentProves(v.garment, threshold, { mrpGap: mrpGapOf(anchorCtx.product, v.c), floor: viaFrame ? FRAME_VERIFY_MIN : 0 });
    if (ok && !(viaFrame && dE > GARMENT_DE_SHIFT)) return { best: v, verification: { level: 'verified', ...v.garment, threshold: need } };
    // The shape check stops at the first frame over the ordinary threshold. A
    // different list price or a colour shift asks for more than that, so read
    // the rest of CLIQ's frames before calling the pair doubtful.
    if (!ok && !viaFrame && score != null && score >= threshold && need > threshold) {
      const full = await garmentScore(gallery, v.c.image);
      if (garmentProves(full, threshold, { mrpGap: mrpGapOf(anchorCtx.product, v.c), floor: WIDE_MIN }).ok) {
        v.garment = { ...full, labelConflict, threshold };
        return { best: v, verification: { level: 'verified', ...v.garment, threshold: Math.max(need, WIDE_MIN) } };
      }
    }
    // The photo fingerprint is the HERO's, so it can only back a hero-frame score.
    if (!viaFrame && samePhotoProves(v.garment, anchorCtx.imageSig, v.candCtx?.imageSig, mrpGapOf(anchorCtx.product, v.c))) {
      return { best: v, verification: { level: 'verified', ...v.garment, via: 'same_photo', photoHamming: v.ev.detail?.image?.hamming ?? null } };
    }
    // SHARED PHOTOS: the same pictures in both galleries is the photoshoot
    // itself, proof that needs no garment in the frame (a trolley bag whose
    // marketing shots are identical on both sites scored 0.92 on shape and
    // waited for review). Only on photos already read for the shape check; the
    // same list price and no colour disagreement are required with it.
    if (frames && !labelConflict && mrpGapOf(anchorCtx.product, v.c) <= MRP_SAME && !(dE != null && dE > GARMENT_DE_MAX)) {
      // Counted on the photos already in hand. One shared photo found and the
      // shape check stopped before reading the rest: fingerprint the remaining
      // few (a download each, no model run) rather than send the pair to review.
      let shared = await sharedPhotos(gallery, [v.c.image, ...frames]);
      if (shared.close === 1 && !shared.exact) shared = await sharedPhotos(gallery, [v.c.image, ...frames], { complete: true });
      if (shared.exact >= 1 || shared.close >= 2) {
        return { best: v, verification: { level: 'verified', ...v.garment, via: 'shared_photos', sharedPhotos: shared.close } };
      }
    }
    if (score != null && (!top || score > top.garment.score)) top = v;
  }
  // No candidate could be parsed at all (models missing, images unreachable):
  // that is "not checked", never evidence of "no ditto".
  if (!top) return { best: viable[0], verification: { level: 'unchecked' } };
  const { score, dE } = top.garment;
  const auditMin = anchorCtx.imageRegion === 'footwear' ? AUDIT_MIN_FOOTWEAR : AUDIT_MIN;
  const aM = anchorCtx.product.mrp, cM = top.c.mrp;
  const mrpGap = aM && cM ? Math.abs(aM - cM) / Math.max(aM, cM) : 0;
  // Weak shape AND a colour shift are two independent disagreements: a
  // look-alike, not a doubtful ditto. Eye-checked on 160 products, 19 of 35
  // look-alikes in the queue sat here and 0 of 6 dittos; of 36 audited dittos
  // only one ever shifted colour past Δe 6, and its shape passed (0.92).
  const shiftedLookalike = score < th.agree && dE != null && dE > GARMENT_DE_SHIFT;
  // Weak shape AND a different list price, likewise: of the reviewed pairs
  // under the gate with a different MRP, 15 were look-alikes and 1 a ditto.
  const pricedLookalike = score < th.agree && mrpGap > MRP_SAME;
  const doubtful = score >= auditMin && !(dE != null && dE > GARMENT_DE_REJECT) && mrpGap < REVIEW_MRP_GAP && !shiftedLookalike && !pricedLookalike;
  const level = doubtful ? 'review' : 'none';
  return { best: top, verification: { level, ...top.garment } };
}

/**
 * The same decision for a shoe or a bag. Proof is either the shape of the
 * product with its colours agreeing everywhere (objectProves), or the same
 * photo in the same colours in both galleries. All photos of both listings are
 * read before a pair is left to a person.
 */
const OBJECT_HOPELESS = 0.5;
export async function pickObject(anchorCtx, shortlist, th) {
  const { garment: gallery, product: anchor } = anchorCtx;
  const at = (v) => String(v.c.image).replace(/^https?:/, '');
  let top = null;
  for (const v of shortlist) {
    const labelConflict = Boolean(v.g.colorConflict), threshold = labelConflict ? th.conflict : th.agree;
    const model = modelMatch(anchor, v.c), mrpGap = mrpGapOf(anchor, v.c);
    const rule = { mrpGap, model, labelConflict, shade: otherShade(anchor, v.c), footwearWords: v.g.footwearWords };
    const others = (v.c.images || []).filter((u) => u && String(u).replace(/^https?:/, '') !== at(v));
    const { need } = objectProves(null, threshold, rule);
    let g = await garmentScore(gallery, v.c.image, need), proof = objectProves(g, threshold, rule), shared = null;
    // Two model numbers are two shoes whatever the photos show; two model names
    // may be one shop's own wording, so the photos are still read for those.
    const named = !labelConflict && (!model.conflict || model.conflict === 'name');
    if (named && !(g?.score < OBJECT_HOPELESS)) shared = await sharedProductPhotos(gallery, [v.c.image, ...others]);
    const via = shared?.main && mrpGap <= MRP_SAME && (shared.exact >= 1 || shared.close >= 2) ? 'shared_photos' : null;
    if (!via && !proof.ok && !shared?.otherColour && named && !model.conflict && CAND_FRAMES && g?.score >= AUDIT_MIN_FOOTWEAR) {
      const more = await garmentScoreFrames(gallery, others.slice(0, CAND_FRAMES), need);
      const byFrame = objectProves(more, threshold, { ...rule, floor: FRAME_VERIFY_MIN });
      if (more && (byFrame.ok || more.score > g.score)) { g = more; proof = byFrame; }
    }
    // One of their photos is one of ours in other colours: a sibling colourway.
    if (shared?.otherColour) proof = { ...proof, ok: false, doubt: proof.doubt ?? 'colour' };
    v.garment = { score: g?.score ?? null, dE: g?.dE ?? null, colours: g?.colours ?? null, labelConflict, threshold: proof.need,
      ...(g?.frame && { frame: g.frame }), ...(model.shared.length && { model: model.shared }), ...(!via && proof.doubt && { doubt: proof.doubt }) };
    if (via) return { best: v, verification: { level: 'verified', ...v.garment, via, sharedPhotos: shared.close } };
    if (proof.ok) return { best: v, verification: { level: 'verified', ...v.garment } };
    // A pair with nothing against it is the better one to ask a person about.
    const rankOf = (x) => (x.garment.score ?? 0) - (x.garment.doubt ? 0.1 : 0);
    if (g && (!top || rankOf(v) > rankOf(top))) top = v;
  }
  if (!top) return { best: shortlist[0], verification: { level: 'unchecked' } };
  const { score, dE, labelConflict, doubt } = top.garment, mrpGap = mrpGapOf(anchor, top.c);
  // Another model by number, or another colour by name and by photo, is an
  // answer already: only a near-identical one is worth a person's time.
  const against = doubt === 'model' || (labelConflict && dE != null && dE > GARMENT_DE_MAX);
  const doubtful = score >= (against ? th.agree : AUDIT_MIN_FOOTWEAR) && !(dE != null && dE > GARMENT_DE_REJECT)
    && mrpGap < REVIEW_MRP_GAP && !(score < th.agree && mrpGap > MRP_SAME);
  return { best: top, verification: { level: doubtful ? 'review' : 'none', ...top.garment } };
}

/**
 * Cheap colour-name affinity, used ONLY to order finalists.
 *
 * Cheap ranking has no image signal, so without this the enrichment budget can
 * be spent entirely on wrong-colourway look-alikes while the correct variant
 * sits just below the cut — every finalist then gets colour-rejected and a real
 * match is reported as a miss.
 *
 * Deliberately a ranking nudge and never a gate: colour NAMES disagree across
 * platforms (the CLIQ "Orange" vs Myntra "Yellow" case), so the image Delta-E
 * remains the authority on shade.
 */
const lastColorWord = (c) => (c ? normalizeText(c).split(' ').filter(Boolean).pop() : null);
function colorAffinity(anchor, candidate) {
  const a = lastColorWord(anchor.color);
  const b = lastColorWord(candidate.color) || lastColorWord(candidate.title);
  if (!a || !b) return 0;
  return a === b ? 1 : 0;
}

/**
 * Resolve a garment type from CLIQ's category breadcrumb, most specific first
 * ("Men's Clothing > Casual Wear > T-shirts & Polos" → tshirt).
 *
 * Titles frequently omit the garment word — "Nike Men England Home Regular Fit"
 * names no garment at all — and the hard gate lets an UNRESOLVED garment pass,
 * since an unknown is not proof of difference. Without this fallback that
 * combination matched a jersey to "Ebernon Low Premium Sneakers" and an Adidas
 * Defender duffle bag to a crew-neck tee. The breadcrumb makes the anchor's
 * garment known, so the gate can actually do its job.
 */
function garmentFromCategoryPath(path) {
  if (!Array.isArray(path)) return null;
  for (let i = path.length - 1; i >= 0; i--) {
    const g = detectGarment(path[i]);
    if (g) return g;
  }
  return null;
}

/**
 * Resolve gender from the PDP, exactly as the garment is resolved from it.
 *
 * CLIQ publishes gender two ways — a `gender` field ("Men") and the breadcrumb
 * ("Men's Clothing > …") — and both are statements CLIQ makes about the
 * product, so either beats inference. Neither is guaranteed: some PDPs return a
 * null gender and an empty hierarchy, and for those the answer is genuinely
 * UNKNOWN.
 *
 * Null is a safe answer here. genderCompatible() treats unknown on either side
 * as "do not reject", so an unresolved gender disarms the gate instead of
 * arming it backwards, and buildQueries() omits the word instead of searching
 * the wrong department.
 */
export function genderFromDetail(detail) {
  // The breadcrumb is where CLIQ actually files the product; its separate
  // `gender` field is sometimes simply wrong — a sweatshirt under "Men's
  // Clothing" tagged Women, a skirt under "Women's Clothing" tagged Men — and
  // trusting it armed the gender gate against the true ditto. So:
  //   · the MOST specific breadcrumb wins ("Kids > Boys Clothing" → boys);
  //   · the field may only REFINE a breadcrumb it agrees with ("Kids" + Boys →
  //     boys), never contradict it;
  //   · no breadcrumb gender → the field.
  // Never less precise than the field alone: "kids" is compatible with girls,
  // so dropping a correct "Boys" field would loosen the gate.
  const stated = detectGender(detail?.gender || '') || null;
  let crumb = null;
  for (const c of Array.isArray(detail?.categoryPath) ? detail.categoryPath : []) {
    const g = detectGender(c);
    if (g && genderSpecificity(g) > genderSpecificity(crumb)) crumb = g;
  }
  if (!crumb) return stated;
  if (stated && genderCompatible(crumb, stated) && genderSpecificity(stated) > genderSpecificity(crumb)) return stated;
  return crumb;
}

/**
 * Pre-detail enrichment: only what the listing record alone can support.
 *
 * The CLIQ category code is deliberately NOT consulted. genderFromCategory()
 * reads a code's first letter as its gender, and CLIQ's merchandise hierarchy
 * does not work that way — `MSH10` carries "ADIDAS Women's Purple TR-ES CREW
 * T-Shirt" and "Outzidr Womens Red Slim Fit Solid Top" alongside menswear. Used
 * as a fallback it did not fill gaps, it filled them WRONGLY: every title that
 * never says its gender came back "men", which then armed the gender hard gate
 * against the correct candidates AND put "men" into the competitor search
 * query. A women's top searched as a men's top finds nothing, and reports NO
 * MATCH for a product both rivals actually sell.
 */
function enrichAnchor(anchor) {
  return {
    ...anchor,
    gender: anchor.gender || detectGender(`${anchor.brand} ${anchor.title}`),
    garment: detectGarment(stripBrand(anchor.title, anchor.brand), anchor.articleType),
  };
}

// A platform where a clean, complete search found no ditto is not searched
// again for NO_DITTO_DAYS: on a daily re-match those pairs cost the most
// (every round runs) and change the least. Outcomes from a search that
// errored or was blocked are never remembered.
const NO_DITTO_OUTCOMES = new Set(['no_match', 'no_results', 'color_mismatch']);
// An import hands over every size of a style, sometimes side by side. The
// second listing waits for the first, then takes its fast lane (the registry's
// refresh lane or the no-ditto memory, both shared by photo) instead of
// repeating the same searches and photo checks concurrently.
const inFlight = new Map(); // `${photo}|${platform}` -> the first listing's run
async function matchOne(anchorCtx, sourceName, opts) {
  const key = anchorCtx.product.image ? `${anchorCtx.product.image}|${sourceName}` : null;
  if (key && inFlight.has(key)) await inFlight.get(key).catch(() => {});
  const run = matchOneListing(anchorCtx, sourceName, opts);
  if (key && !inFlight.has(key)) {
    inFlight.set(key, run);
    run.catch(() => {}).finally(() => { if (inFlight.get(key) === run) inFlight.delete(key); });
  }
  return run;
}
async function matchOneListing(anchorCtx, sourceName, opts) {
  const id = anchorCtx.product.id;
  // The memory answers the questions that were asked then. When the engine
  // would ask something else now (a better query), it has not been answered.
  // The sweep is part of the question: a "no ditto" remembered from a search
  // without it (before it existed) has not been answered.
  const asked = [...buildQueries(anchorCtx.product), ...(MRP_SWEEP && anchorCtx.product.mrp ? ['sweep'] : []), ...(isObject(anchorCtx.imageRegion) ? ['colours by place'] : [])].join(' | ');
  if (!getRegistry(id, sourceName, anchorCtx.product.image)) {
    const neg = recentNoDitto(id, sourceName, Date.now(), anchorCtx.product.image);
    if (neg && String(neg.asked ?? neg.outcome?.query ?? '').startsWith(asked)) return { ...neg.outcome, fromMemory: true, checkedAt: neg.checkedAt, across: neg.across };
  }
  const { searchOk, ...out } = await matchOnePlatform(anchorCtx, sourceName, opts);
  if (NO_DITTO_OUTCOMES.has(out.status) && searchOk) rememberNoDitto(id, sourceName, out, asked, anchorCtx.product.image, searchOk === 'fallback' ? 1 : null).catch(() => {});
  else if (out.status === 'matched') forgetNoDitto(id, sourceName).catch(() => {});
  return out;
}

// Once one shop has a proven listing, the other is searched with that listing's
// brand, title words, code and photo. Of 45 real pairs missed in the September
// sets, 19 had the same product already proven on the other shop.
const CROSS_SEARCH = process.env.CROSS_SEARCH !== 'false';
const SHOP = { myntra: 'Myntra', ajio: 'Ajio' };
/**
 * `first` is what this shop's own search gave; `guide` the listing proven on
 * `other`. The guide only decides what is asked and who is looked at first: a
 * listing found this way is proven against Tata CLiQ's own product, by the same
 * rules, or not at all. Returns the better of the two results.
 */
async function matchAcross(anchorCtx, sourceName, first, other, guide, opts) {
  const anchor = anchorCtx.product, { across, ...own } = first, from = `${other}:${listingKey(other, guide)}`;
  if (!CROSS_SEARCH || !guide?.title || isProven(own) || ['error', 'blocked'].includes(own.status)) return own;
  if (across === from || !guideQueries(anchor, guide).length) return own;
  // Another size of this style may be asking the same thing right now.
  const key = `${anchor.image}|${sourceName}|${from}`;
  if (anchor.image && inFlight.has(key)) {
    const theirs = await inFlight.get(key).catch(() => null);
    if (theirs && !isProven(theirs)) return own;
  }
  const run = matchOnePlatform(anchorCtx, sourceName, { ...opts, guide: { ...guide, shop: other } });
  if (anchor.image) { inFlight.set(key, run); run.catch(() => {}).finally(() => { if (inFlight.get(key) === run) inFlight.delete(key); }); }
  const { searchOk, ...found } = await run;
  if (isProven(found)) forgetNoDitto(anchor.id, sourceName).catch(() => {});
  else if (searchOk) noteAcross(anchor.id, sourceName, anchor.image, from).catch(() => {});
  const better = isProven(found) || (found.status === 'matched' && own.status !== 'matched');
  return better ? { ...found, foundThrough: other } : own;
}

async function matchOnePlatform(anchorCtx, sourceName, { minScore, strictSku, patient = false, guide = null }) {
  const anchor = anchorCtx.product;
  const { search, detail: fetchDetail } = SOURCES[sourceName];
  const queries = guide ? guideQueries(anchor, guide) : buildQueries(anchor);
  // A search worth remembering as "no ditto": every query answered, by the
  // search API (not the storefront fallback's top slices), and asking for a
  // product type. A Tommy Hilfiger trolley bag was "not on Myntra" for 7 days
  // on a fallback search for "tommy hilfiger men".
  // Graded: 'api' is remembered for the full NO_DITTO_DAYS; 'fallback' (some
  // answer came from the storefront's top slices) only until the next day, when
  // the search API usually answers again. Skipping it outright would re-search
  // every such pair on every run of the same day.
  // A sweep cut short (Myntra throttled us) did not see every listing near the
  // MRP, so its "no ditto" is not remembered at all.
  const searchOk = () => (queries.typed !== false && pages.length > 0
    && pages.every((p) => !p.error && !p.blocked && Array.isArray(p.candidates) && !(p.sweep && p.fallback))
    ? (pages.some((p) => p.fallback) ? 'fallback' : 'api') : false);
  const tSearch = Date.now();

  // ── Layer 1: retrieval, cheapest-first ──────────────────────
  // SHARED queries carry no per-product tokens, so they repeat across a whole
  // brand line and hit the response cache; SPECIFIC ones almost never repeat.
  // Run shared first and only pay for specific when shared yields no candidate
  // that clears the gates — recall unchanged, request volume roughly halved on
  // the common path.
  const runQueries = async (qs, opts) =>
    Promise.all(
      qs.map((q) =>
        search(q, opts).then((r) => ({ q, ...r })).catch((err) => ({ q, error: reasonOf(err, `${sourceName} search`), candidates: [] })),
      ),
    );

  const sharedQs = queries.shared?.length ? queries.shared : queries;
  const specificQs = queries.specific ?? [];

  const known = REFRESH_LANE && !guide ? getRegistry(anchor.id, sourceName, anchor.image) : null;
  const fastC = known && getVerdict(anchor.id, sourceName, known, anchor.image)?.verdict !== 'different'
    ? await SOURCES[sourceName].probe(known).catch(() => null) : null;
  let searched = !fastC;
  let pages = fastC ? [{ q: `registry:${known.id}`, candidates: [fastC] }] : await runQueries(sharedQs);
  const byId = new Map();
  const collect = (ps) => {
    for (const p of ps) for (const c of p.candidates || []) if (!byId.has(c.id)) byId.set(c.id, c);
  };
  collect(pages);

  let gated = [...byId.values()].map((c) => ({ c, g: hardGates(anchor, c) }));
  let survivors = gated.filter((x) => x.g.pass);
  const tracePool = (stage) => trace?.({ a: anchor.id, src: sourceName, stage, pool: [...byId.values()].map((c) => { const g = hardGates(anchor, c); return [c.id, c.url, g.pass ? 1 : failedGates(g)]; }) });
  tracePool('shared');

  // Escalate only when the cheap pass found nothing usable.
  // The remembered listing no longer clears the text gates: search as usual.
  if (!searched && !survivors.length) {
    searched = true;
    const shared = await runQueries(sharedQs);
    pages = pages.concat(shared);
    collect(shared);
    gated = [...byId.values()].map((c) => ({ c, g: hardGates(anchor, c) }));
    survivors = gated.filter((x) => x.g.pass);
  }

  let ranSpecific = false;
  if (!survivors.length && specificQs.length) {
    ranSpecific = true;
    const more = await runQueries(specificQs);
    pages = pages.concat(more);
    collect(more);
    gated = [...byId.values()].map((c) => ({ c, g: hardGates(anchor, c) }));
    survivors = gated.filter((x) => x.g.pass);
  }

  // The exact-MRP sweep, at most once per search. Its outcome rides on EVERY
  // result, "no match" included: a cut-short sweep must never read as a finding.
  const sweepStats = {};
  let swept = Boolean(guide); // the shop's own search has swept already
  const runSweep = async () => {
    swept = true;
    const before = byId.size;
    const s = await sweepPlatform(sourceName, anchor, sharedQs[0], [...byId.values()], { patient });
    if (s) { pages = pages.concat({ ...s, sweep: true }); collect([s]); }
    sweepStats.sweepAdded = byId.size - before;
    if (s?.fallback) sweepStats.sweepIncomplete = true;
    tracePool('mrp_sweep');
  };
  // Nothing the ranked queries returned clears the text gates. The sweep is
  // still owed before "no ditto": the twin can sit outside every ranking.
  if (!survivors.length && MRP_SWEEP && anchor.mrp && !swept) {
    await runSweep();
    gated = [...byId.values()].map((c) => ({ c, g: hardGates(anchor, c) }));
    survivors = gated.filter((x) => x.g.pass);
  }

  // A shop that did not answer has said nothing about the product. "Not
  // listed" is only for a shop that was asked and answered.
  const unanswered = (p) => Boolean(p.error || p.blocked || (p.sweep && p.fallback && !p.candidates?.length));
  const incomplete = () => (pages.some(unanswered) ? { searchIncomplete: true } : {});
  if (pages.every(unanswered) && !pages.every((p) => p.blocked)) {
    return { status: 'error', query: sharedQs[0], reason: 'shop_unreachable' };
  }
  if (pages.every((p) => p.blocked)) {
    return { status: 'blocked', query: sharedQs[0], reason: 'blocked' };
  }

  const candidates = [...byId.values()];
  const earlyQuery = pages.map((p) => p.q).join(' | ');
  if (!candidates.length) return { status: 'no_results', ...incomplete(), query: earlyQuery, total: 0, searchOk: searchOk(), timing: { ...sweepStats } };

  const refusedByText = () => {
    const near = gated[0];
    return {
      status: 'no_match',
      ...incomplete(),
      searchOk: searchOk(),
      query: earlyQuery,
      scanned: candidates.length,
      rejectedBy: 'hard_gate',
      timing: { ...sweepStats },
      nearest: near
        ? { brand: near.c.brand, title: near.c.title, price: near.c.price, reasons: near.g.reasons }
        : null,
    };
  };
  // Every listing fails a title rule. The photo rescue below is still owed to
  // them: returning here lost each real pair whose title was the only one found.
  if (!survivors.length && !anchorCtx.garment?.size) return refusedByText();

  const guideSig = guide?.image ? await fetchImageSignature(guide.image, { region: anchorCtx.imageRegion }) : null;
  const photoLike = (sig) => Math.max(imageSimilarity(anchorCtx.imageSig, sig).score ?? 0, guideSig ? imageSimilarity(guideSig, sig).score ?? 0 : 0);
  // ── Layer 3a: cheap ranking (no network) ────────────────────
  // For shoes and bags the title names the model, so it decides who is looked at first.
  const modelNudge = (x) => {
    if (!isObject(anchorCtx.imageRegion)) return 0;
    const m = modelMatch(anchor, x.c);
    return (m.shared.length ? 0.15 : m.names.length ? 0.05 : 0) - (m.conflict === 'name' ? 0.05 : m.conflict ? 0.15 : 0) - (x.g.footwearWords ? 0.05 : 0);
  };
  // The other shop's listing speaks for the product here too, in its own words.
  const likeGuide = async (x, ev) => (guide ? Math.max(0, ((await cheapEvidence(guide, x.c, x.g)).score ?? 0) - (ev.score ?? 0)) : 0);
  const rank = async (list) => (
    await Promise.all(
      list.map(async (x) => {
        const ev = await cheapEvidence(anchor, x.c, x.g);
        return { ...x, ev, nudge: 0.1 * colorAffinity(anchor, x.c) + modelNudge(x) + await likeGuide(x, ev) };
      }),
    )
  ).sort((a, b) => (b.ev.score ?? 0) + b.nudge - ((a.ev.score ?? 0) + a.nudge));

  // ── Layer 3b: enrich finalists in PARALLEL batches ──────────
  // This loop used to run one candidate at a time — up to 10 sequential rounds
  // of (PDP fetch + image fetch) per source, which measured ~24s per click on
  // a mobile uplink. A whole batch now flies together: wall-clock is ONE
  // round-trip per batch, and a second batch fires only if every candidate in
  // the first was rejected (wrong colourway etc.).
  const scored = [];
  const evaluateOne = async (f) => {
    // Sample the candidate's image in the SAME garment region as the anchor —
    // comparing a chest crop against a leg crop is meaningless.
    const [detail, imageSig] = await Promise.all([
      LAZY_DETAIL ? DEFERRED : fetchDetail(f.c).catch(() => ({ available: false, reason: 'page_not_read' })),
      fetchImageSignature(f.c.image, { region: anchorCtx.imageRegion }),
    ]);
    const candCtx = { product: f.c, detail, imageSig };
    const ev = await fullEvidence(anchorCtx, candCtx, f.g);
    const img = ev.detail?.image;

    // ── COLOUR PROOF ────────────────────────────────────────
    // 1. Contradicted colourway → a different variant → a different product.
    // 2. Conflicting colour FAMILIES (grey vs blue, navy vs brown) demand
    //    STRICT image proof — far stricter than COLOR_CONFIRM (15), which was
    //    loose enough to "confirm" grey against blue at Δe 13 and surface a
    //    wrong-colour SKU. Colour names are imperfect (CLIQ "Orange" vs Myntra
    //    "Yellow" is a verified same-product pair at Δe 5.9), so a conflict is
    //    survivable — but only on strong pixel evidence.
    let rejected = null;
    if (f.g.colorMulti && !(img?.deltaE != null && img.deltaE <= 15)) {
      // One side claims MULTICOLOUR: never a name-conflict, but a positive
      // claim that needs moderate image proof (Δe ≤ COLOR_CONFIRM). Without
      // this, a "Multicolor" girls dress matched a WHITE heart-print dress at
      // Δe 25.2 — just under the generic 26 rejection line.
      rejected = 'color_unproven';
    } else if (img?.colorRejected && !f.g.colorAgree) {
      // Image says different shade AND the labels don't agree → reject.
      // When both retailers NAME the same colour family, a bad Δe is far more
      // often model-shot vs flat-lay lighting than a real colourway change —
      // an audit measured 22 false rejections of label-agreeing pairs (Blue vs
      // Blue, olive vs olive, Black vs Black). Rejection demands positive
      // evidence of difference; agreeing labels are positive evidence of SAME.
      rejected = 'color';
    } else if (f.g.colorConflict) {
      // Exact-SKU mode treats any colour-family disagreement as disqualifying.
      const proven = img?.deltaE != null && img.deltaE <= CONFLICT_PROOF_DE;
      if (strictSku || !proven) rejected = 'color_family';
    } else if (strictSku && ev.modelConflict) {
      // Both titles declare brand-issued model codes and none agree — that is
      // positive, category-universal evidence of a DIFFERENT SKU.
      rejected = 'model_mismatch';
    }
    // The region-box colour above samples a fixed crop — backdrop and skin
    // included — and measurably rejected true dittos (22 label-agreeing pairs
    // in one audit; Lyra and Cottinfab in the fresh-80 recall sweep). When the
    // garment check runs, its colour is read from the garment's own pixels, so
    // it decides instead: the old verdict becomes a note, not a veto.
    // Exact-SKU mode keeps its colour-FAMILY rule.
    if (rejected && anchorCtx.garment?.size && rejected !== 'model_mismatch'
      && !(strictSku && rejected === 'color_family')) {
      return { ...f, candCtx, ev, rejected: null, colourNote: rejected };
    }

    return { ...f, candCtx, ev, rejected };
  };

  const tEnrich = Date.now();
  const searchMs = tEnrich - tSearch;
  const timing = { searchMs, enrichMs: 0, garmentMs: 0, enriched: 0, ...sweepStats };
  const proven = (v) => v?.level === 'verified' || v?.level === 'human';
  const RANK = { human: 4, verified: 3, review: 2, none: 1, unchecked: 0 };

  // Rank → enrich the finalists → the ditto decision, for one candidate set.
  const decide = async (list) => {
    const t0 = Date.now();
    const pool = (await rank(list)).slice(0, MAX_SCAN);
    const out = [];
    for (let i = 0; i < pool.length; i += MAX_ENRICH) {
      const batch = await Promise.all(pool.slice(i, i + MAX_ENRICH).map(evaluateOne));
      out.push(...batch);
      // Stop as soon as any batch produced a viable candidate — the next batch
      // is ranked lower and could only matter if everything here was rejected.
      if (batch.some((x) => !x.rejected)) break;
    }
    scored.push(...out);
    timing.enrichMs += Date.now() - t0; timing.enriched += out.length;
    // A pair a reviewer called DIFFERENT is never proposed again, however well it scores.
    const viable = out
      .filter((x) => !x.rejected && getVerdict(anchor.id, sourceName, x.c, anchor.image)?.verdict !== 'different')
      .sort((a, b) => (b.ev.score ?? 0) - (a.ev.score ?? 0));
    if (!viable.length) return null;
    const t1 = Date.now();
    const pick = await pickDitto(anchorCtx, sourceName, viable);
    timing.garmentMs += Date.now() - t1;
    trace?.({ a: anchor.id, src: sourceName, stage: 'decide', ranked: pool.map((x) => x.c.id), enriched: out.map((x) => x.c.id),
      checked: viable.filter((v) => v.garment).map((v) => [v.c.id, v.garment.score, v.garment.dE]), level: pick.verification.level });
    return { ...pick, viable };
  };

  let result = await decide(survivors);
  timing.lane = searched ? 'discovery' : 'refresh';
  // The remembered listing did not re-prove: full discovery, merged.
  if (!searched && !proven(result?.verification)) {
    searched = true;
    timing.lane = 'refresh_fallback';
    const seen = new Set(byId.keys());
    const shared = await runQueries(sharedQs);
    pages = pages.concat(shared);
    collect(shared);
    const fresh = [...byId.values()].filter((c) => !seen.has(c.id)).map((c) => ({ c, g: hardGates(anchor, c) })).filter((x) => x.g.pass);
    const second = fresh.length ? await decide(fresh) : null;
    if (second && (!result || RANK[second.verification.level] > RANK[result.verification.level]
      || (RANK[second.verification.level] === RANK[result.verification.level] && (second.verification.score ?? 0) > (result.verification.score ?? 0)))) {
      result = { ...second, viable: [...second.viable, ...(result?.viable || [])] };
    }
  }

  // ── Match registry ──────────────────────────────────────────
  // A ditto proven on an earlier run can be missing from today's results (the
  // same products flip between runs on search noise alone). Re-fetch the
  // remembered listing live and put it through the same check; a reviewer's
  // SAME pins it, anything else must re-verify on today's photos.
  const remembered = guide ? null : getRegistry(anchor.id, sourceName, anchor.image);
  if (remembered && !proven(result?.verification)
    && getVerdict(anchor.id, sourceName, remembered, anchor.image)?.verdict !== 'different') {
    let c = byId.get(remembered.id);
    if (!c) {
      c = await SOURCES[sourceName].probe(remembered).catch(() => null);
      if (c) byId.set(c.id, c);
    }
    timing.registry = c ? 'found' : 'gone';
    if (c && !scored.some((x) => x.c.id === c.id)) {
      const mem = await decide([{ c, g: hardGates(anchor, c) }]);
      if (mem && RANK[mem.verification.level] > RANK[result?.verification.level ?? 'unchecked']) {
        result = { ...mem, viable: [...mem.viable, ...(result?.viable || [])] };
        timing.registry = 'recovered';
      }
    }
  }

  // ── Identity escalation ─────────────────────────────────────
  // The cheap queries can return look-alikes that clear every gate while the
  // real listing only surfaces for the SPECIFIC query ("... self pattern",
  // "... flared jeans") — two audited misses were exactly this. So escalate
  // whenever the ditto is not PROVEN, not only when nothing cleared the gates.
  // Products with a verified ditto never pay for it.
  if (!proven(result?.verification) && !ranSpecific && specificQs.length) {
    ranSpecific = true;
    const seen = new Set(byId.keys());
    const more = await runQueries(specificQs);
    pages = pages.concat(more);
    collect(more);
    tracePool('specific');
    const fresh = [...byId.values()].filter((c) => !seen.has(c.id))
      .map((c) => ({ c, g: hardGates(anchor, c) })).filter((x) => x.g.pass);
    timing.escalated = fresh.length;
    if (fresh.length) {
      const second = await decide(fresh);
      if (second && (!result || RANK[second.verification.level] > RANK[result.verification.level]
        || (RANK[second.verification.level] === RANK[result.verification.level]
          && (second.verification.score ?? 0) > (result.verification.score ?? 0)))) {
        result = { ...second, viable: [...second.viable, ...(result?.viable || [])] };
      }
    }
  }
  if (MRP_SWEEP && anchor.mrp && !proven(result?.verification)) {
    if (!swept) { await runSweep(); Object.assign(timing, sweepStats); }
  } else if (DEEP_SEARCH && !guide && !proven(result?.verification) && DEEP_OPTS[sourceName]) {
    const before = byId.size;
    const deep = await runQueries(sharedQs, DEEP_OPTS[sourceName]);
    pages = pages.concat(deep);
    collect(deep);
    timing.deepAdded = byId.size - before;
    tracePool('deep');
  }
  // ── Photo sweep ─────────────────────────────────────────────
  // Text ranking cannot separate 100+ same-brand look-alikes, and only the top
  // MAX_SCAN were examined. A photo fingerprint is cheap (small image, no
  // model), so fingerprint the next survivors and fully check the ones whose
  // photos look most like CLIQ's.
  if (!proven(result?.verification) && anchorCtx.imageSig) {
    const examined = new Set(scored.map((x) => x.c.id));
    const rest = [...byId.values()].filter((c) => !examined.has(c.id))
      .map((c) => ({ c, g: hardGates(anchor, c) }))
      .filter((x) => x.g.pass && getVerdict(anchor.id, sourceName, x.c, anchor.image)?.verdict !== 'different');
    if (rest.length) {
      const t0 = Date.now();
      // Every listing at CLIQ's MRP gets a fingerprint, not only the best by
      // text: that is where the twin is (93% of proven twins share the MRP),
      // and the sweep can bring dozens of them. The rest by text rank as before.
      const ranked = await rank(rest);
      const atMrp = ranked.filter((x) => mrpGapOf(anchor, x.c) <= MRP_SAME);
      const pre = [...new Set([...atMrp, ...ranked.slice(0, PHOTO_SWEEP_N)])];
      const sigs = await Promise.all(pre.map((x) => fetchImageSignature(x.c.image, { region: anchorCtx.imageRegion })));
      const byPhoto = pre.map((x, i) => ({ x, s: photoLike(sigs[i]) }))
        .sort((a, b) => b.s - a.s).map((y) => y.x);
      const top = byPhoto.slice(0, PHOTO_SWEEP_TOP);
      timing.photoSwept = pre.length; timing.photoSweepMs = Date.now() - t0;
      trace?.({ a: anchor.id, src: sourceName, stage: 'sweep', rest: rest.length, photo: pre.map((x, i) => [x.c.id, Number((imageSimilarity(anchorCtx.imageSig, sigs[i]).score ?? 0).toFixed(3))]), top: top.map((x) => x.c.id) });
      const take = (next) => {
        if (next && (!result || RANK[next.verification.level] > RANK[result.verification.level]
          || (RANK[next.verification.level] === RANK[result.verification.level]
            && (next.verification.score ?? 0) > (result.verification.score ?? 0)))) {
          result = { ...next, viable: [...next.viable, ...(result?.viable || [])] };
        }
      };
      take(await decide(top));
      const more = anchor.mrp ? byPhoto.slice(PHOTO_SWEEP_TOP).filter((x) => x.c.mrp && mrpGapOf(anchor, x.c) <= MRP_SAME).slice(0, PHOTO_SWEEP_MORE) : [];
      for (let i = 0; i < more.length && !proven(result?.verification); i += MAX_ENRICH) {
        const next = await decide(more.slice(i, i + MAX_ENRICH));
        const v = next?.verification;
        if (v?.level === 'verified' && !v.via && v.score < WIDE_MIN) next.verification = { ...v, level: 'review' };
        take(next);
        timing.photoSweepMore = Math.min(i + MAX_ENRICH, more.length);
      }
    }
  }

  // ── Text-gate rescue ────────────────────────────────────────
  // Garment type and fit come from how each site WORDS its title: "Shirt
  // Dress" vs "Midi Dress", "Slim Flare" vs "Bootcut" — five audited dittos
  // were discarded here before any photo was seen. When nothing is proven
  // yet, the pixels get the final word on candidates that failed ONLY those
  // text gates (brand and gender must still agree). Because the text
  // disagrees, only full automatic proof counts — never the review band.
  if (!proven(result?.verification) && anchorCtx.garment?.size) {
    const soft = [...byId.values()].map((c) => ({ c, g: hardGates(anchor, c) }))
      .filter((x) => !x.g.pass && x.g.reasons.brand.ok && x.g.reasons.gender.ok
        && getVerdict(anchor.id, sourceName, x.c, anchor.image)?.verdict !== 'different');
    if (soft.length) {
      const t0 = Date.now();
      const th = learnedThresholds();
      const sameMrp = (x) => Boolean(anchor.mrp && x.c.mrp) && mrpGapOf(anchor, x.c) <= MRP_SAME;
      const ranked = (await rank(soft)).filter((x, i) => i < GATE_RESCUE_N || sameMrp(x));
      const sigs = await Promise.all(ranked.map((x) => fetchImageSignature(x.c.image, { region: anchorCtx.imageRegion })));
      const photo = new Map(ranked.map((x, i) => [x, guideSig ? photoLike(sigs[i]) : imageSimilarity(anchorCtx.imageSig, sigs[i]).score]));
      const shortlist = rescueShortlist(ranked, { photo, sameMrp });
      for (const x of shortlist) garmentVector(x.c.image, anchorCtx.garment.region);
      const textTop = new Set(ranked.slice(0, GATE_RESCUE_N));
      let win = null, doubtful = null; // the best of each: the text already disagrees with all of them
      for (const x of shortlist) {
        const labelConflict = Boolean(x.g.colorConflict);
        const threshold = labelConflict ? th.conflict : th.agree;
        const mrpGap = mrpGapOf(anchor, x.c);
        if (isObject(anchorCtx.garment.region)) {
          const seen = await pickObject(anchorCtx, [{ ...x, g: { ...x.g, footwearWords: true } }], th);
          const { level, score, dE, threshold: need } = seen.verification;
          if (level === 'verified' && (!win || score > win.g.score)) win = { x, g: { score, dE }, labelConflict, need, via: seen.verification.via && 'gate_rescue_same_photo' };
          continue;
        }
        let g = await garmentScore(anchorCtx.garment, x.c.image, threshold);
        let floor = textTop.has(x) ? GATE_RESCUE_MIN : WIDE_MIN;
        if (g?.score >= threshold && !garmentProves(g, threshold, { mrpGap, floor }).ok) {
          // Stopped at the first frame over the ordinary threshold: read the rest.
          const full = await garmentScore(anchorCtx.garment, x.c.image);
          if (full && full.score > g.score) { g = full; floor = WIDE_MIN; }
        }
        const { ok, need } = garmentProves(g, threshold, { mrpGap, floor });
        const found = { x, g, labelConflict, need };
        if (ok) { if (!win || g.score > win.g.score) win = found; continue; }
        if (!(g?.score >= GATE_RESCUE_MIN)) continue;
        // Same studio pose + a plain garment can fake a photo match (navy chinos
        // vs navy checked trousers: fingerprint 3, shape 0.915), so overruling
        // the text through the same-photo proof still needs the rescue floor.
        if (samePhotoProves(g, anchorCtx.imageSig, await fetchImageSignature(x.c.image, { region: anchorCtx.imageRegion }), mrpGap)) {
          if (!win || g.score > win.g.score) win = { ...found, via: 'gate_rescue_same_photo' };
        } else if (garmentProves(g, threshold, { mrpGap, floor: GATE_RESCUE_MIN }).ok && (!doubtful || g.score > doubtful.g.score)) doubtful = found;
      }
      // Strong, but only seen by looking further than was measured: a person decides.
      const level = win ? 'verified' : 'review';
      if (!win && doubtful && RANK[result?.verification?.level ?? 'unchecked'] <= RANK.review
        && !(result?.verification?.level === 'review' && (result.verification.score ?? 0) >= doubtful.g.score)) win = doubtful;
      timing.garmentMs += Date.now() - t0;
      timing.rescued = soft.length;
      trace?.({ a: anchor.id, src: sourceName, stage: 'rescue', soft: soft.length, shortlist: shortlist.map((x) => x.c.id), win: win?.x.c.id ?? null });
      if (win) {
        const full = await evaluateOne(win.x); // PDP + attributes for the report; its old colour veto is superseded by pixels
        const verification = { level, via: win.via || 'gate_rescue', score: win.g.score, dE: win.g.dE,
          labelConflict: win.labelConflict, threshold: win.need,
          overruled: Object.entries(win.x.g.reasons).filter(([, r]) => r?.ok === false).map(([k]) => k) };
        full.garment = { score: win.g.score, dE: win.g.dE, labelConflict: win.labelConflict, threshold: win.need };
        result = { best: { ...full, rejected: null }, verification, viable: [{ ...full, rejected: null }] };
      }
    }
  }
  const query = pages.map((p) => p.q).join(' | ');

  if (!result && !scored.length) return refusedByText();
  if (!result) {
    const c = scored[0];
    return {
      status: 'color_mismatch',
      ...incomplete(),
      searchOk: searchOk(),
      timing,
      query,
      scanned: byId.size,
      nearest: { brand: c.c.brand, title: c.c.title, deltaE: c.ev.detail?.image?.deltaE ?? null },
    };
  }

  const { verification, viable } = result;
  let { best } = result;
  // Now — and only now — the chosen candidate's PDP: its specs, description and
  // size chart for the report, and its full-evidence score.
  if (best.candCtx?.detail === DEFERRED && verification.level !== 'none') {
    const t0 = Date.now();
    const detail = await fetchDetail(best.c).catch(() => ({ available: false, reason: 'page_not_read' }));
    const candCtx = { ...best.candCtx, detail };
    best = { ...best, candCtx, ev: await fullEvidence(anchorCtx, candCtx, best.g) };
    timing.detailMs = Date.now() - t0;
  }
  const dittoProven = proven(verification);
  if (dittoProven) rememberDitto(anchor.id, sourceName, best.c, verification, { photo: anchor.image, mrpGap: anchor.mrp && best.c.mrp ? mrpGapOf(anchor, best.c) : null }).catch(() => {});

  // A look-alike is not a match. Report "no ditto" and keep the nearest
  // candidate for reference — never present it as the same product.
  if (verification.level === 'none') {
    return {
      status: 'no_match',
      ...incomplete(),
      searchOk: searchOk(),
      timing,
      query,
      scanned: byId.size,
      rejectedBy: 'not_ditto',
      verification,
      nearest: {
        brand: best.c.brand, title: best.c.title, price: best.c.price, mrp: best.c.mrp,
        url: best.c.url, image: best.c.image, score: best.ev.score, garmentScore: verification.score ?? null,
      },
    };
  }

  // Garment identity outranks the text-evidence tiers: a verified ditto is an
  // exact match even when titles are terse or the MRP differs (that is a price
  // finding, not a disqualifier); a doubtful pair must reach the audit queue.
  let cls = dittoProven ? { type: 'DITTO SKU', surfaced: true }
    : verification.level === 'review' ? { type: 'NEEDS REVIEW', surfaced: true }
    : classify(best.ev.score, minScore);
  const reason = explain(best.ev, best.g);
  if (dittoProven) reason.why.unshift(verification.level === 'human' ? 'Confirmed same product by a reviewer' : verification.via === 'shared_photos' ? 'Same photos on both sites' : `Same ${isObject(anchorCtx.imageRegion) ? 'product' : 'garment'} in the photos (${Math.round(verification.score * 100)}%)`);
  if (!dittoProven && verification.doubt) reason.differences.unshift(verification.doubt === 'model' ? 'The titles name different models' : 'The colours differ in the photos or on the sites');
  if (verification.via === 'gate_rescue') {
    reason.differences.unshift(`The sites describe the ${verification.overruled.map((k) => (k === 'garment' ? 'product type' : k)).join(' and ')} differently; the photos ${dittoProven ? 'show the same garment' : 'look like the same garment'}`);
  }

  if (guide) reason.why.push(`Found through the match on ${SHOP[guide.shop]}`);

  // A surviving colour-label conflict can never be an EXACT/CLOSE match. The
  // pixels agree but the retailers disagree about the colourway, so the SKU is
  // unproven — report it as PARTIAL and say why, rather than claiming 86%.
  if (best.g.colorConflict && cls.surfaced && !dittoProven && verification.level !== 'review') {
    cls = { type: 'PARTIAL MATCH', surfaced: true };
    reason.differences.unshift(
      `The sites name different colours (${best.g.reasons.color.anchor} and ${best.g.reasons.color.cand}). Please check`,
    );
  }

  // ── Strict-SKU surfacing gates (audit-derived, see constants above) ──
  let rejectedBy = null;
  if (!cls.surfaced) rejectedBy = 'low_confidence';
  else if (strictSku && !dittoProven && verification.level !== 'review') {
    const aM = anchor.mrp, cM = best.c.mrp;
    const mrpDelta = aM != null && cM != null ? Math.abs(aM - cM) / Math.max(aM, cM) : null;
    // Identity override: a shared brand-issued model code plus an agreeing
    // colour label identifies the SKU more strongly than list price does —
    // retailers do revise MRP for the same style (Levi's 541 sat at a 9.3%
    // delta across platforms). Widen tolerance for those candidates only.
    const identityProven = (best.ev.modelShared?.length ?? 0) > 0 && best.g.colorAgree;
    const mrpTolerance = identityProven ? 0.15 : STRICT_MRP_TOLERANCE;
    if (mrpDelta != null && mrpDelta > mrpTolerance) rejectedBy = 'mrp_mismatch';
    else if ((best.ev.score ?? 0) < STRICT_MIN_TIER) rejectedBy = 'below_strict_tier';
    else {
      // ── Ambiguity: the commodity-product case ────────────────
      // "Navy blue slim jeans" has near-identical same-brand siblings; when
      // runner-up candidates score within noise of the winner, choosing one is
      // a guess, not a match. BUT ambiguity only matters when the near-ties
      // DISAGREE on price — if they all cost the same, the price-intelligence
      // answer is identical whichever sibling is the true SKU.
      const bestImg = best.ev.detail?.image?.score ?? null;
      // A proven garment identity is not a tie, whatever the text scores say.
      const rivals = dittoProven ? [] : viable.filter((v) => v !== best).filter((v) => {
        if ((best.ev.score ?? 0) - (v.ev.score ?? 0) > AMBIGUITY_DELTA) return false;
        if (v.c.id === best.c.id) return false;
        if (v.c.price == null || best.c.price == null) return false;
        if (Math.abs(v.c.price - best.c.price) / Math.max(v.c.price, best.c.price) <= AMBIGUITY_PRICE_TIE) return false;
        // Image-dominance tie-break: photos are the one signal titles can't
        // fake. If the winner's image evidence clearly beats the rival's
        // (e.g. plain polo vs pocket polo shot), the tie is not real.
        const rivalImg = v.ev.detail?.image?.score ?? null;
        if (bestImg != null && rivalImg != null && bestImg - rivalImg > IMAGE_DOMINANCE) return false;
        return true;
      });
      if (rivals.length) {
        return {
          status: 'ambiguous',
          timing,
          query,
          scanned: byId.size,
          reason: 'several_alike',
          candidates: [best, ...rivals].slice(0, 3).map((v) => ({
            title: v.c.title, brand: v.c.brand, price: v.c.price, mrp: v.c.mrp,
            color: v.c.color, url: v.c.url, image: v.c.image,
            score: v.ev.score,
          })),
        };
      }
    }
  }

  if (rejectedBy) {
    return {
      status: 'no_match',
      ...incomplete(),
      searchOk: searchOk(),
      timing,
      query,
      scanned: byId.size,
      rejectedBy,
      nearest: {
        brand: best.c.brand, title: best.c.title, price: best.c.price, mrp: best.c.mrp,
        url: best.c.url, score: best.ev.score, reasons: best.g.reasons, differences: reason.differences,
      },
    };
  }

  const c = best.c;
  const d = best.candCtx.detail;
  return {
    status: 'matched',
    verification,
    timing,
    query,
    scanned: byId.size,
    score: best.ev.score,
    matchType: cls.type,
    signals: best.ev.signals,
    coverage: best.ev.coverage,
    reasons: best.g.reasons,
    why: reason.why,
    differences: reason.differences,
    // The four sub-scores the report renders under "AI Comparison Scores".
    scores: {
      title: best.ev.detail?.title?.score ?? null,
      description: best.ev.detail?.description?.score ?? null,
      attributes: best.ev.detail?.attributes?.match?.score ?? null,
      image: best.ev.detail?.image?.score ?? null,
      overall: best.ev.score,
    },
    imageCheck: best.ev.detail?.image ?? null,
    attributeDetail: best.ev.detail?.attributes?.match ?? null,
    attributes: canonicalAttributes(c, d),
    content: contentQuality(c, d),
    detailAvailable: Boolean(d?.available),
    detailReason: d?.available ? null : d?.reason || null,
    product: {
      id: c.id, brand: c.brand, title: c.title, color: c.color,
      mrp: c.mrp, price: c.price, currency: c.currency, priceAt: c.priceAt ?? null,
      discountPercent: c.discountPercent,
      rating: d?.rating ?? c.rating,
      ratingCount: d?.ratingCount ?? c.ratingCount,
      image: c.image, url: c.url, sizes: c.sizes, inventory: c.inventory,
      description: d?.description ?? null,
      countryOfOrigin: d?.countryOfOrigin ?? null,
      returnPolicy: d?.returnPolicy ?? null,
      deliveryModes: d?.deliveryModes ?? [],
      offers: d?.offers ?? [],
      inStock: d?.inStock ?? null,
      seller: d?.seller ?? null,
      sellerRating: d?.sellerRating ?? null,
      reviewCount: d?.reviewCount ?? null,
      sizeGuide: d?.sizeGuide ?? null,
      // Where a shop's product page gave nothing, its search listing still
      // carries the photos and the category.
      images: d?.images?.length ? d.images : c.images ?? [],
      categoryPath: d?.categoryPath?.length ? d.categoryPath : [c.category?.segment, c.category?.vertical, c.category?.brick].filter(Boolean),
      gender: c.gender ?? d?.gender ?? null,
      articleType: c.articleType ?? null,
    },
  };
}

/**
 * Match one CLIQ anchor against every competitor source.
 * Anchor PDP + image signature are fetched ONCE and shared across sources.
 */
export async function matchAnchor(anchorRaw, { minScore = 0.58, strictSku = true, patient = false } = {}) {
  const tStart = Date.now();
  const anchor = enrichAnchor(anchorRaw);

  // The image sampling region depends on the garment type. When the TITLE
  // already names the garment (the common case), detail and image fetch fly in
  // parallel; only a garment-silent title serializes them, because then the
  // region must wait for the PDP breadcrumb.
  const detailPromise = fetchCliqDetail(anchor.id).catch(() => ({ available: false, reason: 'page_not_read' }));
  let detail, imageSig, imageRegion;
  if (anchor.garment) {
    imageRegion = regionForGarment(anchor.garment);
    [detail, imageSig] = await Promise.all([
      detailPromise,
      fetchImageSignature(anchor.image, { region: imageRegion }),
    ]);
  } else {
    detail = await detailPromise;
    imageRegion = regionForGarment(garmentFromCategoryPath(detail?.categoryPath));
    imageSig = await fetchImageSignature(anchor.image, { region: imageRegion });
  }

  // The price and MRP on the product page now, not the ones stored when the
  // product was first seen: both are compared, and the MRP also gates the match.
  // Not readable: the stored price stays, with the time it was really read.
  const live = detail?.available && detail.price != null
    ? { price: detail.price, mrp: detail.mrp ?? anchor.mrp, discountPercent: detail.discountPercent ?? null, currency: detail.currency ?? anchor.currency, priceAt: detail.priceAt }
    : { priceAt: anchor.priceAt ?? null };

  // The PDP breadcrumb is the most reliable garment signal CLIQ publishes —
  // fold it in before gating.
  const resolved = {
    ...anchor,
    ...live,
    categoryPath: detail?.categoryPath ?? [],
    garment: anchor.garment || garmentFromCategoryPath(detail?.categoryPath),
    gender: genderFromDetail(detail) || anchor.gender,
  };
  // Started now, awaited per source after its search: CLIQ's gallery is parsed
  // while Myntra and Ajio are still answering.
  const garment = anchorGallery([anchor.image, ...(detail?.images ?? [])], imageRegion);
  garment.at(0); // warm the hero while the searches run
  const anchorCtx = { product: resolved, detail, imageSig, imageRegion, garment };
  const anchorMs = Date.now() - tStart;

  const names = Object.keys(SOURCES);
  const settled = await Promise.all(
    names.map(async (n) => {
      const t0 = Date.now();
      const m = await matchOne(anchorCtx, n, { minScore, strictSku, patient }).catch((err) => { console.error(`[match] ${anchor.id} on ${n}:`, err); return { status: 'error', reason: 'internal_error' }; });
      m.tookMs = Date.now() - t0;
      return m;
    }),
  );
  const competitors = {};
  await Promise.all(names.map(async (n, i) => {
    const o = names.findIndex((_, j) => j !== i && isProven(settled[j]));
    const t0 = Date.now(), { across, ...own } = settled[i];
    competitors[n] = o < 0 ? own : await matchAcross(anchorCtx, n, settled[i], names[o], settled[o].product, { minScore, strictSku, patient })
      .catch((err) => { console.error(`[match] ${anchor.id} on ${n}, through ${names[o]}:`, err); return own; });
    competitors[n].tookMs = own.tookMs + Date.now() - t0;
  }));

  const comparison = {
    anchor: {
      // `resolved`, not `anchor` — gender and garment are only settled once the
      // PDP has been read, and the saved comparison must record what actually
      // gated the match, not the pre-detail guess.
      id: anchor.id, brand: anchor.brand, title: anchor.title, color: anchor.color,
      gender: resolved.gender, garment: resolved.garment,
      mrp: resolved.mrp, price: resolved.price, currency: resolved.currency,
      discountPercent: resolved.discountPercent, priceAt: resolved.priceAt,
      rating: detail?.rating ?? anchor.rating,
      ratingCount: detail?.ratingCount ?? anchor.ratingCount,
      image: anchor.image, url: anchor.url, styleCode: anchor.styleCode,
      description: detail?.description ?? null,
      countryOfOrigin: detail?.countryOfOrigin ?? null,
      returnPolicy: detail?.returnPolicy ?? null,
      deliveryModes: detail?.deliveryModes ?? [],
      offers: detail?.offers ?? [],
      inStock: detail?.inStock ?? null,
      seller: detail?.seller ?? null,
      sellerRating: detail?.sellerRating ?? null,
      reviewCount: detail?.reviewCount ?? null,
      // CLIQ publishes sizes with live per-size stock on the PDP's variant list.
      sizes: (detail?.sizes ?? []).map((s) => s.size),
      inventory: (detail?.sizes ?? []).map((s) => ({
        size: s.size, available: s.available, count: s.stock || null,
      })),
      sizeGuide: detail?.sizeGuide ?? null,
      sizeGuideReason: detail?.sizeGuideReason ?? null,
      images: detail?.images ?? [],
      categoryPath: detail?.categoryPath ?? [],
      attributes: canonicalAttributes(anchor, detail),
      content: contentQuality(anchor, detail),
      detailAvailable: Boolean(detail?.available),
    },
    competitors,
    summary: summarize(resolved.price, competitors),
    matchedAt: new Date().toISOString(),
    timing: { anchorMs, totalMs: Date.now() - tStart },
  };
  // Worked out again whenever it is read (matching/chart-store.mjs); kept here
  // so a saved comparison holds what was shown on the day.
  return { ...comparison, sizeChart: sizeChartOf(comparison) };
}

export async function matchMany(anchors, { concurrency = 5, minScore, strictSku, onProgress } = {}) {
  const results = new Array(anchors.length);
  let idx = 0, done = 0;
  async function worker() {
    while (idx < anchors.length) {
      const i = idx++;
      try {
        results[i] = await matchAnchor(anchors[i], { minScore, strictSku });
      } catch (err) {
        // One bad anchor must never abort a batch run.
        console.error(`[match] ${anchors[i]?.id}:`, err);
        results[i] = {
          anchor: anchors[i], error: 'internal_error', competitors: {},
          summary: { prices: {}, cheapest: null, matchedCount: 0 },
        };
      }
      done++;
      onProgress?.(done, anchors.length, results[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, anchors.length) }, worker));
  return results;
}
