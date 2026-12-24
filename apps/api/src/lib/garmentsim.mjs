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
import { Worker } from 'node:worker_threads';
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { cacheGet, cacheSet } from '../cache/fetch-cache.mjs';
import { deltaE } from './imagecolor.mjs';
import { photoPrint, printDistance } from './photoprint.mjs';
import { coloursAgree, compareColours, photoColours } from './photocolour.mjs';
export { MODELS } from './garment-worker.mjs';

export const GARMENT_ENABLED = process.env.GARMENT_VERIFY !== 'false';
// 0.92, not 0.90: across both audits (labelled 80 + fresh batch) every wrong
// auto-verification — plain same-brand shirts, trousers, jeans — scored 0.900–
// 0.913, and all 84 verified pairs at 0.92+ were correct. Identical photos under
// 0.92 still verify through the same-photo proof; the rest go to review.
export const DITTO_MIN = Number(process.env.GARMENT_DITTO || 0.92);
// Retailers disagreeing on the colour NAME is common for true dittos ("white"
// vs "pink" on a pink-striped white shirt), but it is also exactly what a
// same-cut, different-colourway sibling looks like — so demand stronger proof.
export const DITTO_MIN_LABEL_CONFLICT = Number(process.env.GARMENT_DITTO_CONFLICT || 0.95);
// 8, not fewer: an audited ditto (7 Alt trousers) matched only on CLIQ's 6th frame.
const GALLERY_MAX = 8;
const HERO_HOPELESS = 0.5;
const TTL = 60 * 24 * 3600;

// Parse cache key includes the working resolution: vectors from different
// sizes are not comparable.
const SEG_SIZE = Number(process.env.GARMENT_SEG_SIZE || 512);

// ── Parse workers ─────────────────────────────────────────────
// The parse runs off the main thread (see garment-worker.mjs). One worker
// parses serially, and the whole pipeline is bound by parse count × parse time,
// while one onnxruntime session uses a fraction of a many-core machine. So
// GARMENT_PROCS > 1 runs that many worker PROCESSES in parallel, each with its
// share of the cores. (Not threads: onnxruntime-node crashes when loaded in two
// threads of one process.) GARMENT_PROCS=1 is the single worker thread.
// Unset = 2 on 8+ cores (the measured config: -19% throughput, -28% p50 on 160
// products, accuracy identical), else 1.
const PROCS = Math.max(1, Number(process.env.GARMENT_PROCS || (availableParallelism() >= 8 ? 2 : 1)));
const WORKER_URL = new URL('./garment-worker.mjs', import.meta.url);
const pool = [];
let warned = false;
let seq = 0;
function onReply(entry, { id, v, lab, ph, pc, grid, ms, error }) {
  const p = entry.pending.get(id);
  entry.pending.delete(id);
  if (!entry.pending.size) entry.idle(); // never hold the process open while idle
  if (!p) return;
  if (error) {
    if (!warned) {
      warned = true;
      console.warn(`[garment] parse failed (${error}) — if models are missing run "npm run models" once; ditto check reports 'unchecked' meanwhile`);
    }
    p.resolve(null);
  } else {
    stats.parsed++; stats.parseMs += ms;
    p.resolve({ v: new Float32Array(v), lab, ph: ph ?? null, ...(grid && { grid, pc }) });
  }
}
function spawn(slot) {
  const entry = { pending: new Map() };
  const fail = (err) => {
    if (pool[slot] !== entry) return;
    if (!entry.closing) console.warn('[garment] worker stopped:', err?.message ?? err);
    for (const p of entry.pending.values()) p.resolve(null);
    pool[slot] = null;
  };
  if (PROCS === 1) {
    const w = new Worker(WORKER_URL);
    Object.assign(entry, {
      send: (msg, ab) => w.postMessage(msg, [ab]),
      busy: () => w.ref(),
      idle: () => w.unref(),
    });
    w.on('message', (m) => onReply(entry, m));
    w.on('error', fail);
    w.on('exit', (code) => fail(`exit ${code}`));
  } else {
    const threads = process.env.GARMENT_THREADS || String(Math.max(1, Math.floor(availableParallelism() / PROCS)));
    const c = fork(fileURLToPath(WORKER_URL), [], {
      serialization: 'advanced',
      env: { ...process.env, GARMENT_THREADS: threads },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    Object.assign(entry, {
      send: (msg) => c.send(msg),
      busy: () => { c.ref(); c.channel?.ref(); },
      idle: () => { c.unref(); c.channel?.unref(); },
    });
    c.on('message', (m) => onReply(entry, m));
    c.on('error', fail);
    c.on('exit', (code) => fail(`exit ${code}`));
    process.once('exit', () => { entry.closing = true; c.kill(); });
  }
  return (pool[slot] = entry);
}
function parseInWorker(buf, region) {
  return new Promise((resolve) => {
    let best = null;
    for (let i = 0; i < PROCS; i++) {
      const e = pool[i] || spawn(i);
      if (!best || e.pending.size < best.pending.size) best = e;
    }
    const id = ++seq;
    best.pending.set(id, { resolve });
    best.busy();
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    best.send({ id, buf: ab, region }, ab);
  });
}

// Emptied when it reaches its limit.
const memo = new Map();
const stats = { parsed: 0, parseMs: 0, cacheHits: 0 };
/** Garment-parse cost so far: how many images were parsed, and CPU time per parse. */
export const garmentStats = () => ({ ...stats, msPerParse: stats.parsed ? Math.round(stats.parseMs / stats.parsed) : null });
const MEMO_MAX = 4000;

const norm = (u) => (u.startsWith('//') ? `https:${u}` : u).replace(/^http:/, 'https:');

// A failed download leaves the pair 'unchecked' and can cost a true ditto
// (measured: Louis Philippe/ajio unchecked cold, verified 0.989 on a retry).
// Rate limits (429), 5xx and network errors are transient: back off and retry.
// Anything else (404, 403) is a real answer.
async function fetchImage(u) {
  for (let t = 0; t < 4; t++) {
    try {
      const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status !== 429 && res.status < 500) return null;
    } catch { /* network: transient */ }
    await new Promise((r) => setTimeout(r, 400 * 2 ** t + Math.random() * 250));
  }
  return null;
}

/**
 * The garment in `url`: { v: L2-normalised DINOv2 CLS vector, lab: its colour
 * or null when no garment could be parsed }. null on failure. Never throws.
 */
/**
 * A cached vector back to floats. Small Buffers are carved out of Node's shared
 * 8 KB pool, so `.buffer` is the whole pool: copy exactly this Buffer's bytes,
 * or every cache hit reads 2048 floats of unrelated memory (measured: garment
 * scores of 5e68 on the replay server).
 */
export function decodeVector(base64) {
  const b = Buffer.from(base64, 'base64');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

// Shoes and bags are compared more strictly than clothes: colour by place on the
// product, and photos that must agree in colour as well as in outline.
export const isObject = (region) => region === 'footwear' || region === 'bag';
const vectorKey = (u, region) => `garm:${isObject(region) ? 'v4' : 'v3'}:s${SEG_SIZE}:${region}:${u}`;
export function garmentVector(url, region = 'top') {
  if (!GARMENT_ENABLED || !url) return Promise.resolve(null);
  const u = norm(url);
  const key = vectorKey(u, region);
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
    if (hit?.v) vec = { v: decodeVector(hit.v), lab: hit.lab ?? null, ph: hit.ph ?? null, ...(hit.grid && { grid: hit.grid, pc: hit.pc ?? null }) };
    else {
      const buf = await fetchImage(u);
      if (!buf) return null; // a failed download is not evidence — never cached
      vec = await parseInWorker(buf, region);
      if (!vec) return null; // parse failed — not evidence, not cached
      cacheSet(key, { v: Buffer.from(vec.v.buffer).toString('base64'), lab: vec.lab, ph: vec.ph, ...(vec.grid && { grid: vec.grid, pc: vec.pc }) }, TTL).catch(() => {});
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
  const parsed = () => frames.filter(Boolean); // the frames some candidate has already asked for
  const unparsed = () => list.filter((_, i) => !frames[i]).map(norm);
  return { region, size: list.length, urls: list.map(norm), at: (i) => (frames[i] ??= garmentVector(list[i], region)), parsed, unparsed };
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
  const object = isObject(gallery.region);
  let best = null;
  for (let f = 0; f < gallery.size; f++) {
    const a = await gallery.at(f);
    if (!a) continue;
    let d = 0; for (let i = 0; i < a.v.length; i++) d += a.v[i] * c.v[i];
    const seen = object ? compareColours(a.grid, c.grid, { slack: 2 }) : null;
    const now = { score: d, dE: a.lab && c.lab ? deltaE(a.lab, c.lab) : seen?.dE ?? null, ...(object && { colours: coloursAgree(seen) }) };
    // Of two frames good enough on shape, the one whose colours agree is the evidence.
    if (!best || (d >= enough && best.score >= enough && now.colours !== best.colours ? now.colours : d > best.score)) best = now;
    if (best.score >= enough && (!object || best.colours)) break;
    // A garment this far from CLIQ's hero is not one the gallery rescues: the
    // lowest audited rescue started at 0.598. Skipping the other frames here
    // is where most of the time goes on products that have no ditto.
    if (f === 0 && best.score < HERO_HOPELESS) break;
  }
  return best && { ...best, score: Number(best.score.toFixed(4)), dE: best.dE == null ? null : Number(best.dE.toFixed(1)) };
}

/**
 * garmentScore with the candidate side a gallery too: the best of the
 * candidate's frames against CLIQ's gallery. A true ditto comes from the same
 * photoshoot, so some frame pair is the same pose of the same garment; the
 * hero alone often is not. Stops as soon as a frame reaches `enough`.
 */
export async function garmentScoreFrames(gallery, candUrls, enough = 1) {
  let best = null;
  for (const u of candUrls) {
    const s = await garmentScore(gallery, u, enough);
    if (s && (!best || (s.score >= enough && best.score >= enough && s.colours !== best.colours ? s.colours : s.score > best.score))) best = { ...s, frame: u };
    if (best?.score >= enough && best.colours !== false) break;
  }
  return best;
}

// ── Shared photos ─────────────────────────────────────────────
// A brand ships one photoshoot to every marketplace, so a ditto usually has the
// very same pictures in both galleries, whatever order or canvas each site
// uses. Eye-labelled on 389 pairs: 0 of 110 look-alikes shared two photos at
// <=20 of 256 or one at <=12 (their closest single photo: 19), against 48 of
// 271 dittos.
export const PHOTO_CLOSE = Number(process.env.PHOTO_CLOSE || 20);
export const PHOTO_EXACT = Number(process.env.PHOTO_EXACT || 12);
export { printDistance };

// Fingerprint of a photo the shape check never parsed: one download, no model run.
const prints = new Map();
function printOnly(u) {
  if (!prints.has(u)) {
    if (prints.size >= MEMO_MAX) prints.clear();
    prints.set(u, fetchImage(u).then((buf) => (buf ? photoPrint(buf) : null)).catch(() => null));
  }
  return prints.get(u);
}

/**
 * How many of the candidate's photos also appear in CLIQ's gallery:
 * { close, exact }. By default it counts only photos ALREADY parsed for the
 * shape check (both sides): no request, no model run. `complete` also
 * fingerprints the photos that check stopped short of — a download each, still
 * no model run — for the caller that has seen one shared photo and needs to
 * know whether there is a second.
 */
export async function sharedPhotos(gallery, candUrls, { complete = false } = {}) {
  const ours = (await Promise.all(gallery?.parsed?.() ?? [])).map((x) => x?.ph).filter(Boolean);
  if (complete) for (const u of gallery?.unparsed?.() ?? []) { const p = await printOnly(u); if (p) ours.push(p); }
  let close = 0, exact = 0;
  if (!ours.length) return { close, exact };
  for (const url of new Set((candUrls || []).filter(Boolean).map(norm))) {
    const parsed = memo.get(vectorKey(url, gallery.region));
    const mine = parsed ? (await parsed)?.ph : complete ? await printOnly(url) : null;
    if (!mine) continue;
    const d = Math.min(...ours.map((o) => printDistance(o, mine) ?? Infinity));
    if (d <= PHOTO_CLOSE) close++;
    if (d <= PHOTO_EXACT) exact++;
  }
  return { close, exact };
}

// ── Shoes and bags: the same photo, in the same colours ──────
// Two colourways of a shoe are shot from the same place, so their outlines give
// near-identical fingerprints. For these products a shared photo must also agree
// in colour everywhere, and one of the shared photos must be a listing's main
// photo: a brand's size guide or box shot appears in many galleries.
const shots = new Map();
async function readShot(u) {
  const key = `shot:v1:${u}`, hit = await cacheGet(key).catch(() => null);
  if (hit?.pc) return hit;
  const buf = await fetchImage(u);
  if (!buf) return null;
  const shot = { ph: await photoPrint(buf), pc: await photoColours(buf) };
  cacheSet(key, shot, TTL).catch(() => {});
  return shot;
}
function shotOf(u, region) {
  const key = vectorKey(u, region);
  if (memo.has(key)) return memo.get(key);
  if (!shots.has(u)) {
    if (shots.size >= MEMO_MAX) shots.clear();
    shots.set(u, readShot(u).catch(() => null).then((r) => { if (!r) shots.delete(u); return r; }));
  }
  return shots.get(u);
}

/** { ph, pc } of two photos: is it the same photo, and in the same colours? */
export function samePhoto(a, b) {
  const d = printDistance(a?.ph, b?.ph), c = compareColours(a?.pc, b?.pc);
  if (d == null || d > PHOTO_CLOSE || !c) return null;
  return { exact: d <= PHOTO_EXACT, sameColours: coloursAgree(c, { strict: true }) };
}

/**
 * All the photos of both listings, compared by photo and colour:
 * { close, exact, main, otherColour }. `candUrls` starts with the candidate's
 * main photo. A download each for photos not read yet, and no model run.
 */
export async function sharedProductPhotos(gallery, candUrls) {
  if (!GARMENT_ENABLED) return { close: 0, exact: 0, main: false, otherColour: false };
  const read = (urls) => Promise.all(urls.map((u) => shotOf(u, gallery.region)));
  const theirs = [...new Set((candUrls || []).filter(Boolean).map(norm))];
  const [A, B] = await Promise.all([read(gallery?.urls ?? []), read(theirs)]);
  const out = { close: 0, exact: 0, main: false, otherColour: false };
  B.forEach((b, j) => {
    let hit = null, other = false;
    A.forEach((a, i) => {
      const s = samePhoto(a, b);
      if (!s) return;
      if (!s.sameColours) { other = true; return; }
      hit = { exact: hit?.exact || s.exact, main: hit?.main || i === 0 || j === 0 };
    });
    if (hit) { out.close++; if (hit.exact) out.exact++; if (hit.main) out.main = true; } else if (other) out.otherColour = true;
  });
  return out;
}
