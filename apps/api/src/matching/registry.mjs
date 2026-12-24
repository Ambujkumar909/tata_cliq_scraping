/**
 * Match registry — the dittos we have already proven, per CLIQ product and
 * platform, so a proven match survives the next run's search noise.
 *
 * Measured: the same engine on the same products flipped proven dittos in and
 * out between runs (a listing absent from one day's Myntra/Ajio results), and
 * 2 of the 5 products missed on the final run were found on other runs.
 *
 * The registry is memory, never proof: a remembered listing is re-fetched live
 * (price, still listed) and put back through the normal garment check; only a
 * reviewer's SAME skips that (the existing verdict pin). A reviewer's DIFFERENT
 * removes the entry and blocks the pair for good (matching/verdicts.mjs).
 *
 * Admission is stricter than verification, so a borderline auto-match never
 * becomes sticky: reviewer SAME, a photo proof, shape >= 0.95 with no colour
 * shift, or a verified pair at the SAME list price. Tommy "Sonny" (shape 0.945,
 * a 5% MRP gap) still fails it. The same-MRP clause was added after a day-2
 * re-run lost two eye-checked dittos the registry had not kept (Park Avenue at
 * 0.926, adidas Z.N.E. at 0.971 with dE 6.7) when search stopped returning them.
 *
 * One JSON file under CACHE_DIR, like the verdicts: entries are earned, and
 * must not expire with a cache TTL.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { writeDurable, keepAside } from '../lib/durable.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'registry.json');
export const REGISTRY_ENABLED = process.env.REGISTRY !== 'false';
const ADMIT_SHAPE = Number(process.env.REGISTRY_ADMIT_SHAPE || 0.95);
const ADMIT_DE = Number(process.env.REGISTRY_ADMIT_DE || 6);

const entries = new Map(); // `${cliqId}|${platform}` -> entry
// CLIQ lists each size of a style as its own listing, with the same photos.
// The same hero photo is the same product, so a ditto proven for one listing
// is the remembered ditto of its siblings too (measured on a 334-listing
// file: 75 styles had siblings, and 5 had the ditto on some sizes only).
const byPhoto = new Map(); // `${photo}|${platform}` -> entry
const index = (e) => { if (e.photo) byPhoto.set(`${e.photo}|${e.platform}`, e); };
try {
  if (existsSync(FILE)) for (const e of JSON.parse(readFileSync(FILE, 'utf8'))) { entries.set(`${e.cliqId}|${e.platform}`, e); index(e); }
} catch (err) {
  console.warn('[registry] could not read', FILE, err.message, '| kept at', keepAside(FILE));
}

let writing = Promise.resolve();
function flush() {
  writing = writing.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeDurable(FILE, JSON.stringify([...entries.values()], null, 1));
  }).catch((err) => console.warn('[registry] write failed:', err.message));
  return writing;
}

/** Would this proven match be trusted enough to remember? */
export function admits(verification, { human = false, mrpGap = null } = {}) {
  if (human || verification?.level === 'human') return true;
  if (verification?.level !== 'verified') return false;
  if (verification.via === 'same_photo' || verification.via === 'shared_photos') return true;
  if (mrpGap != null && mrpGap <= 0.005) return true;
  return verification.score >= ADMIT_SHAPE && verification.dE != null && verification.dE <= ADMIT_DE;
}

/** The remembered ditto of this listing, or (given its hero `photo`) of a sibling listing of the same style. */
export const getRegistry = (cliqId, platform, photo = null) => (REGISTRY_ENABLED
  ? entries.get(`${cliqId}|${platform}`) || (photo && byPhoto.get(`${photo}|${platform}`)) || null : null);

/** Remember a proven listing (a snapshot, so it can be re-found without search). */
export async function rememberDitto(cliqId, platform, c, verification, { human = false, photo = null, mrpGap = null } = {}) {
  if (!REGISTRY_ENABLED || !cliqId || !c?.id || !c.url || !admits(verification, { human, mrpGap })) return null;
  const key = `${cliqId}|${platform}`;
  const prev = entries.get(key);
  const now = new Date().toISOString();
  const e = {
    cliqId, platform, photo: photo ?? prev?.photo ?? null,
    id: String(c.id), url: c.url,
    listing: { brand: c.brand, title: c.title, color: c.color ?? null, gender: c.gender ?? null, articleType: c.articleType ?? null,
      image: c.image ?? null, images: c.images ?? [], mrp: c.mrp ?? null, category: c.category ?? null },
    state: human || verification?.level === 'human' ? 'human' : (prev?.state === 'human' && prev.id === String(c.id) ? 'human' : 'auto'),
    score: verification?.score ?? null, dE: verification?.dE ?? null, via: verification?.via ?? null,
    firstSeen: prev?.id === String(c.id) ? prev.firstSeen : now, lastVerified: now,
  };
  entries.set(key, e);
  index(e);
  negatives.delete(key); // a ditto now exists here
  if (e.photo) negByPhoto.delete(`${e.photo}|${platform}`);
  await flush();
  return e;
}

/**
 * A listing someone points at as this product's ditto: a competitor URL in the
 * uploaded sheet, or pasted by a person who can see it on the site. It is not
 * proof and never shown as a match by itself: like any remembered listing it is
 * fetched live and put through the full check. It only guarantees the engine
 * looks at it, which search cannot (a marketplace drops an out-of-stock listing
 * from its results the same hour, while its product page stays up).
 */
export async function suggestDitto(cliqId, platform, url, photo = null) {
  if (!REGISTRY_ENABLED || !cliqId || !url) return null;
  const key = `${cliqId}|${platform}`;
  if (entries.has(key)) return entries.get(key); // a proven or pinned listing outranks a hint
  const id = platform === 'myntra' ? /\/(\d{6,})(?:\/buy)?(?:[?#]|$)/.exec(url)?.[1] : /\/p\/([A-Za-z0-9_-]+)/.exec(url)?.[1];
  if (!id) return null;
  const e = { cliqId, platform, photo, id: String(id), url: url.split(/[?#]/)[0], listing: {}, state: 'hint',
    score: null, dE: null, via: null, firstSeen: new Date().toISOString(), lastVerified: null };
  entries.set(key, e);
  await flush();
  return e;
}

export async function forgetDitto(cliqId, platform) {
  const e = entries.get(`${cliqId}|${platform}`);
  if (!e) return;
  entries.delete(`${cliqId}|${platform}`);
  if (e.photo && byPhoto.get(`${e.photo}|${platform}`)?.id === e.id) byPhoto.delete(`${e.photo}|${platform}`);
  await flush();
}

/**
 * Seed the registry from saved comparisons (a deploy onto existing data):
 * every proven pair that meets the admission rule, reviewer SAME included.
 * Idempotent; returns how many were added.
 */
export async function backfillRegistry(comparisons) {
  if (!REGISTRY_ENABLED) return 0;
  let added = 0, tagged = 0;
  for (const [cliqId, cmp] of comparisons) {
    for (const [platform, m] of Object.entries(cmp?.competitors || {})) {
      if (m?.status !== 'matched') continue;
      const photo = cmp.anchor?.image ?? null, had = entries.get(`${cliqId}|${platform}`);
      if (had) { if (!had.photo && photo && had.id === String(m.product?.id)) { had.photo = photo; index(had); tagged++; } continue; }
      const v = m.verification, aM = cmp.anchor?.mrp, cM = m.product?.mrp;
      const mrpGap = aM && cM ? Math.abs(aM - cM) / Math.max(aM, cM) : null;
      if (!admits(v, { mrpGap })) continue;
      if (await rememberDitto(cliqId, platform, m.product, v, { human: v?.level === 'human', photo, mrpGap })) added++;
    }
  }
  if (tagged) await flush();
  return added;
}

export const registryStats = () => ({
  entries: entries.size,
  human: [...entries.values()].filter((e) => e.state === 'human').length,
  enabled: REGISTRY_ENABLED,
});

// ── No-ditto memory ───────────────────────────────────────────
// A clean, complete search that found no ditto for a product on a platform is
// remembered for NO_DITTO_DAYS, so a daily re-match does not re-run every
// discovery round on pairs that measured as the most expensive and the least
// likely to change. Expiry is the re-check: a newly listed ditto is found at
// most NO_DITTO_DAYS later. 0 disables.
const NO_DITTO_DAYS = Number(process.env.NO_DITTO_DAYS ?? 7);
const NEG_FILE = resolve(DIR, 'no-ditto.json');
const negatives = new Map();
// Sizes of one style are separate listings with the same photos and the same
// search: the answer one of them got is the answer for all of them.
const negByPhoto = new Map(); // `${photo}|${platform}` -> entry
const indexNeg = (e) => { if (e.photo) negByPhoto.set(`${e.photo}|${e.platform}`, e); };
try {
  if (existsSync(NEG_FILE)) for (const e of JSON.parse(readFileSync(NEG_FILE, 'utf8'))) { negatives.set(`${e.cliqId}|${e.platform}`, e); indexNeg(e); }
} catch (err) {
  console.warn('[registry] could not read', NEG_FILE, err.message, '| kept at', keepAside(NEG_FILE));
}
let negWriting = Promise.resolve();
function flushNeg() {
  negWriting = negWriting.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeDurable(NEG_FILE, JSON.stringify([...negatives.values()], null, 1));
  }).catch((err) => console.warn('[registry] no-ditto write failed:', err.message));
  return negWriting;
}

export function recentNoDitto(cliqId, platform, now = Date.now(), photo = null) {
  if (!REGISTRY_ENABLED || !NO_DITTO_DAYS) return null;
  const e = negatives.get(`${cliqId}|${platform}`) || (photo && negByPhoto.get(`${photo}|${platform}`)) || null;
  return e && now - Date.parse(e.checkedAt) <= Math.min(e.days ?? NO_DITTO_DAYS, NO_DITTO_DAYS) * 86_400_000 ? e : null;
}

export async function rememberNoDitto(cliqId, platform, outcome, asked = null, photo = null, days = null) {
  if (!REGISTRY_ENABLED || !NO_DITTO_DAYS || !cliqId) return;
  const { status, rejectedBy = null, nearest = null, query = null } = outcome || {};
  const e = { cliqId, platform, photo, checkedAt: new Date().toISOString(), asked, ...(days ? { days } : {}), outcome: { status, rejectedBy, nearest, query } };
  negatives.set(`${cliqId}|${platform}`, e);
  indexNeg(e);
  await flushNeg();
}

export async function forgetNoDitto(cliqId, platform) {
  const e = negatives.get(`${cliqId}|${platform}`);
  if (!e) return;
  negatives.delete(`${cliqId}|${platform}`);
  if (e.photo && negByPhoto.get(`${e.photo}|${platform}`) === e) negByPhoto.delete(`${e.photo}|${platform}`);
  await flushNeg();
}

/** This "no match" has also been asked with the other shop's listing `from`, so it is not asked with it again. */
export async function noteAcross(cliqId, platform, photo, from) {
  const e = recentNoDitto(cliqId, platform, Date.now(), photo);
  if (!e || e.across === from) return;
  e.across = from;
  await flushNeg();
}
