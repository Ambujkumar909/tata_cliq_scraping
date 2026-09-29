/**
 * Garment identity — is the competitor listing the SAME physical product?
 *
 * Whole-photo similarity measures the photo, not the product: two different
 * jeans shot in the same pose on white score higher than one garment shot on
 * two models. So the garment is cut out first (SegFormer clothes parser), laid
 * on neutral grey, and embedded with DINOv2 — a model trained for instance
 * identity, not "same kind of thing".
 *
 * The anchor side is CLIQ's whole gallery: brands hand every marketplace the
 * same photoshoot, but each platform picks a different frame as its hero, so
 * the competitor's hero is very often one of CLIQ's non-hero frames.
 *
 * Measured on 80 random live CLIQ products, every pair hand-labelled
 * (data/audit-ditto-80.json): gallery-max ≥ 0.90 verified 33 of 36 true ditto
 * pairs with zero look-alikes, given the colour-label rule below. The live
 * thresholds come from learnedThresholds() in matching/verdicts.mjs, which
 * starts from these defaults and moves only on human verdicts.
 */
import { pipeline, RawImage, env } from '@huggingface/transformers';
import sharp from 'sharp';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheGet, cacheSet } from '../cache/fetch-cache.mjs';
import { rgb2lab, deltaE } from './imagecolor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
env.cacheDir = process.env.MODEL_DIR || resolve(__dirname, '..', '..', '.cache', 'models');
// The server never downloads models by itself: they are fetched once, on
// purpose, with `npm run models` (~52 MB). Missing models degrade the ditto
// check to 'unchecked' instead of silently pulling files at request time.
env.allowRemoteModels = process.env.ALLOW_MODEL_DOWNLOAD === 'true';
export const MODELS = [
  ['image-segmentation', 'Xenova/segformer_b2_clothes', '28 MB'],
  ['image-feature-extraction', 'onnx-community/dinov2-small', '24 MB'],
];

export const GARMENT_ENABLED = process.env.GARMENT_VERIFY !== 'false';
export const DITTO_MIN = Number(process.env.GARMENT_DITTO || 0.90);
// Retailers disagreeing on the colour NAME is common for true dittos ("white"
// vs "pink" on a pink-striped white shirt), but it is also exactly what a
// same-cut, different-colourway sibling looks like — so demand stronger proof.
export const DITTO_MIN_LABEL_CONFLICT = Number(process.env.GARMENT_DITTO_CONFLICT || 0.95);
// 8, not fewer: an audited ditto (7 Alt trousers) matched only on CLIQ's 6th frame.
const GALLERY_MAX = 8;
const HERO_HOPELESS = 0.5;
const TTL = 60 * 24 * 3600;

// SegFormer (ATR label set) classes that ARE the product, per sampling region.
// 'object' (bags, watches) has no parse class — the trimmed photo is used.
const CLASSES = {
  top: ['Upper-clothes', 'Dress', 'Scarf'],
  bottom: ['Pants', 'Skirt'],
  footwear: ['Left-shoe', 'Right-shoe'],
};
const ANY_CLOTHING = ['Upper-clothes', 'Dress', 'Pants', 'Skirt', 'Scarf'];

let models = null;
let warned = false;
// Working resolution of the garment parse. Its mask only crops the garment
// and samples its colour; the identity embedding is taken at 224 px anyway.
// ponytail: set from a clean benchmark (512 px 698 ms, 256 px 194 ms per image); re-validate on the audit sets before lowering.
const SEG_SIZE = Number(process.env.GARMENT_SEG_SIZE || 512);
const loadModels = () =>
  (models ??= Promise.all(MODELS.map(([task, id]) => pipeline(task, id, { dtype: 'q8' }))).then((ms) => {
    ms[0].processor.image_processor.size = { height: SEG_SIZE, width: SEG_SIZE };
    return ms;
  }).catch((err) => {
    if (!warned) {
      warned = true;
      console.warn(`[garment] models unavailable (${err.message}) — run "npm run models" once; ditto check reports 'unchecked' until then`);
    }
    models = null;
    throw err;
  }));

// One inference at a time: onnxruntime already spreads a single run across all
// cores, so concurrent runs only thrash the CPU and slow every request.
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

// ponytail: unbounded-ish Map capped by clear-at-limit; an LRU if memory ever matters.
const memo = new Map();
const stats = { parsed: 0, parseMs: 0, cacheHits: 0 };
/** Garment-parse cost so far: how many images were parsed, and CPU time per parse. */
export const garmentStats = () => ({ ...stats, msPerParse: stats.parsed ? Math.round(stats.parseMs / stats.parsed) : null });
const MEMO_MAX = 4000;

const norm = (u) => (u.startsWith('//') ? `https:${u}` : u).replace(/^http:/, 'https:');

async function fetchImage(u) {
  for (let t = 0; t < 3; t++) {
    try {
      const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status < 500) return null;
    } catch { /* retry */ }
  }
  return null;
}

async function garmentImage(buf, region, seg) {
  const { data, info } = await sharp(buf).resize({ height: SEG_SIZE, withoutEnlargement: true })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const parts = await seg(new RawImage(new Uint8ClampedArray(data), W, H, 3));
  const maskOf = (labels) => {
    const mask = new Uint8Array(W * H);
    let area = 0;
    for (const s of parts) {
      if (!labels.includes(s.label)) continue;
      const m = s.mask.data;
      for (let i = 0; i < mask.length; i++) if (m[i] > 127 && !mask[i]) { mask[i] = 1; area++; }
    }
    return { mask, area };
  };
  // The expected class first; when the garment type is unknown (a category the
  // taxonomy has never seen) or the expected class is absent, whatever
  // clothing the photo shows — on a fashion listing, the clothing IS the
  // product. Garment-less photos (flat-lay shoes, objects) still fall through.
  let { mask, area } = maskOf(CLASSES[region] || ANY_CLOTHING);
  if (area < W * H * 0.02 && region !== 'footwear') ({ mask, area } = maskOf(ANY_CLOTHING));
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  if (area) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  let out, lab = null;
  if (area < W * H * 0.02) {
    // Nothing parsed as garment (flat-lay shoes, close-ups, objects): use the
    // photo with its studio border trimmed rather than guessing a region.
    out = await sharp(buf).trim({ threshold: 20 }).removeAlpha()
      .resize(224, 224, { fit: 'contain', background: '#808080' }).raw().toBuffer();
  } else {
    // The garment's own colour: per-channel median of its CIELAB pixels. Read
    // from the parse mask, so backdrop and skin — what made the old region-box
    // colour noisy — never enter it; the median keeps a logo or stripe from
    // dragging it. Shape (DINOv2) is near colour-blind, so this is what tells a
    // royal-blue polo from the same polo in navy.
    const L = [], A = [], B = [];
    for (let i = 0; i < mask.length; i += 3) {
      if (!mask[i]) continue;
      const [l, a, b] = rgb2lab(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
      L.push(l); A.push(a); B.push(b);
    }
    const med = (v) => v.sort((x, y) => x - y)[v.length >> 1];
    lab = [med(L), med(A), med(B)];
    const px = Buffer.from(data);
    for (let i = 0; i < mask.length; i++) if (!mask[i]) px[i * 3] = px[i * 3 + 1] = px[i * 3 + 2] = 128;
    out = await sharp(px, { raw: { width: W, height: H, channels: 3 } })
      .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
      .resize(224, 224, { fit: 'contain', background: '#808080' }).raw().toBuffer();
  }
  return { img: new RawImage(new Uint8ClampedArray(out), 224, 224, 3), lab };
}

/**
 * The garment in `url`: { v: L2-normalised DINOv2 CLS vector, lab: its colour
 * or null when no garment could be parsed }. null on failure. Never throws.
 */
export function garmentVector(url, region = 'top') {
  if (!GARMENT_ENABLED || !url) return Promise.resolve(null);
  const u = norm(url);
  const key = `garm:v3:s${SEG_SIZE}:${region}:${u}`;
  // The in-flight promise is memoised, so concurrent callers (both platforms,
  // prefetch + score) share one download and one parse.
  if (memo.has(key)) return memo.get(key);
  if (memo.size >= MEMO_MAX) memo.clear();
  const p = computeVector(u, region, key).then((v) => { if (!v) memo.delete(key); return v; });
  memo.set(key, p);
  return p;
}

async function computeVector(u, region, key) {
  let vec = null;
  try {
    const hit = await cacheGet(key);
    if (hit?.v) stats.cacheHits++;
    if (hit?.v) vec = { v: new Float32Array(Buffer.from(hit.v, 'base64').buffer.slice(0)), lab: hit.lab ?? null };
    else {
      const buf = await fetchImage(u);
      if (!buf) return null; // a failed download is not evidence — never cached
      vec = await serial(async () => {
        const t = Date.now();
        const [seg, dino] = await loadModels();
        const { img, lab } = await garmentImage(buf, region, seg);
        const out = await dino(img);
        const v = Float32Array.from(out.data.subarray(0, out.dims[2]));
        let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
        for (let i = 0; i < v.length; i++) v[i] /= n;
        stats.parsed++; stats.parseMs += Date.now() - t;
        return { v, lab };
      });
      cacheSet(key, { v: Buffer.from(vec.v.buffer).toString('base64'), lab: vec.lab }, TTL).catch(() => {});
    }
  } catch {
    return null;
  }
  return vec;
}

/**
 * The anchor's gallery, parsed LAZILY and shared by every competitor source.
 * Frame i is parsed only when some candidate is still unproven after frames
 * 0..i-1 — 24 of 30 audited dittos were proven on the hero alone, so most
 * never pay for the rest. Each frame is parsed at most once.
 */
export function anchorGallery(urls, region) {
  const seen = new Set();
  const list = urls.filter((u) => u && !seen.has(norm(u)) && seen.add(norm(u))).slice(0, GALLERY_MAX);
  const frames = new Array(list.length);
  return { region, size: list.length, at: (i) => (frames[i] ??= garmentVector(list[i], region)) };
}

/**
 * Garment agreement between the candidate's hero and the anchor's gallery:
 * { score: best shape cosine, dE: garment-colour Δe on that same frame pair }.
 * Stops as soon as the shape reaches `enough`. null when either side could not
 * be parsed — "unknown", never "different". dE is null when a side had no
 * parseable garment (flat-lay fallback), which is likewise not a difference.
 */
export async function garmentScore(gallery, candUrl, enough = 1) {
  if (!gallery?.size) return null;
  const c = await garmentVector(candUrl, gallery.region);
  if (!c) return null;
  let best = null;
  for (let f = 0; f < gallery.size; f++) {
    const a = await gallery.at(f);
    if (!a) continue;
    let d = 0; for (let i = 0; i < a.v.length; i++) d += a.v[i] * c.v[i];
    if (!best || d > best.score) best = { score: d, dE: a.lab && c.lab ? deltaE(a.lab, c.lab) : null };
    if (best.score >= enough) break;
    // A garment this far from CLIQ's hero is not one the gallery rescues: the
    // lowest audited rescue started at 0.598. Skipping the other frames here
    // is where most of the time goes on products that have no ditto.
    if (f === 0 && best.score < HERO_HOPELESS) break;
  }
  return best && { score: Number(best.score.toFixed(4)), dE: best.dE == null ? null : Number(best.dE.toFixed(1)) };
}
