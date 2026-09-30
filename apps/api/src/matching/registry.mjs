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
 * becomes sticky: reviewer SAME, the same-photo proof, or shape >= 0.95 with
 * no colour shift. Both wrong auto-matches ever measured fail it (Tommy
 * "Sonny" shape 0.945; AD by Arvind colour dE 8.3).
 *
 * One JSON file under CACHE_DIR, like the verdicts: entries are earned, and
 * must not expire with a cache TTL.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'registry.json');
export const REGISTRY_ENABLED = process.env.REGISTRY !== 'false';
const ADMIT_SHAPE = Number(process.env.REGISTRY_ADMIT_SHAPE || 0.95);
const ADMIT_DE = Number(process.env.REGISTRY_ADMIT_DE || 6);

const entries = new Map(); // `${cliqId}|${platform}` -> entry
try {
  if (existsSync(FILE)) for (const e of JSON.parse(readFileSync(FILE, 'utf8'))) entries.set(`${e.cliqId}|${e.platform}`, e);
} catch (err) {
  console.warn('[registry] could not read', FILE, err.message);
}

let writing = Promise.resolve();
function flush() {
  writing = writing.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeFile(`${FILE}.tmp`, JSON.stringify([...entries.values()], null, 1), 'utf8');
    await rename(`${FILE}.tmp`, FILE);
  }).catch((err) => console.warn('[registry] write failed:', err.message));
  return writing;
}

/** Would this proven match be trusted enough to remember? */
export function admits(verification, { human = false } = {}) {
  if (human || verification?.level === 'human') return true;
  if (verification?.level !== 'verified') return false;
  if (verification.via === 'same_photo') return true;
  return verification.score >= ADMIT_SHAPE && verification.dE != null && verification.dE <= ADMIT_DE;
}

export const getRegistry = (cliqId, platform) => (REGISTRY_ENABLED ? entries.get(`${cliqId}|${platform}`) || null : null);

/** Remember a proven listing (a snapshot, so it can be re-found without search). */
export async function rememberDitto(cliqId, platform, c, verification, { human = false } = {}) {
  if (!REGISTRY_ENABLED || !cliqId || !c?.id || !c.url || !admits(verification, { human })) return null;
  const key = `${cliqId}|${platform}`;
  const prev = entries.get(key);
  const now = new Date().toISOString();
  const e = {
    cliqId, platform,
    id: String(c.id), url: c.url,
    listing: { brand: c.brand, title: c.title, color: c.color ?? null, gender: c.gender ?? null, articleType: c.articleType ?? null,
      image: c.image ?? null, images: c.images ?? [], mrp: c.mrp ?? null, category: c.category ?? null },
    state: human || verification?.level === 'human' ? 'human' : (prev?.state === 'human' && prev.id === String(c.id) ? 'human' : 'auto'),
    score: verification?.score ?? null, dE: verification?.dE ?? null, via: verification?.via ?? null,
    firstSeen: prev?.id === String(c.id) ? prev.firstSeen : now, lastVerified: now,
  };
  entries.set(key, e);
  negatives.delete(key); // a ditto now exists here
  await flush();
  return e;
}

export async function forgetDitto(cliqId, platform) {
  if (entries.delete(`${cliqId}|${platform}`)) await flush();
}

/**
 * Seed the registry from saved comparisons (a deploy onto existing data):
 * every proven pair that meets the admission rule, reviewer SAME included.
 * Idempotent; returns how many were added.
 */
export async function backfillRegistry(comparisons) {
  if (!REGISTRY_ENABLED) return 0;
  let added = 0;
  for (const [cliqId, cmp] of comparisons) {
    for (const [platform, m] of Object.entries(cmp?.competitors || {})) {
      if (m?.status !== 'matched' || entries.has(`${cliqId}|${platform}`)) continue;
      const v = m.verification;
      if (!admits(v)) continue;
      if (await rememberDitto(cliqId, platform, m.product, v, { human: v?.level === 'human' })) added++;
    }
  }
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
try {
  if (existsSync(NEG_FILE)) for (const e of JSON.parse(readFileSync(NEG_FILE, 'utf8'))) negatives.set(`${e.cliqId}|${e.platform}`, e);
} catch (err) {
  console.warn('[registry] could not read', NEG_FILE, err.message);
}
let negWriting = Promise.resolve();
function flushNeg() {
  negWriting = negWriting.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeFile(`${NEG_FILE}.tmp`, JSON.stringify([...negatives.values()], null, 1), 'utf8');
    await rename(`${NEG_FILE}.tmp`, NEG_FILE);
  }).catch((err) => console.warn('[registry] no-ditto write failed:', err.message));
  return negWriting;
}

export function recentNoDitto(cliqId, platform, now = Date.now()) {
  if (!REGISTRY_ENABLED || !NO_DITTO_DAYS) return null;
  const e = negatives.get(`${cliqId}|${platform}`);
  return e && now - Date.parse(e.checkedAt) <= NO_DITTO_DAYS * 86_400_000 ? e : null;
}

export async function rememberNoDitto(cliqId, platform, outcome) {
  if (!REGISTRY_ENABLED || !NO_DITTO_DAYS || !cliqId) return;
  const { status, rejectedBy = null, nearest = null, query = null } = outcome || {};
  negatives.set(`${cliqId}|${platform}`, { cliqId, platform, checkedAt: new Date().toISOString(), outcome: { status, rejectedBy, nearest, query } });
  await flushNeg();
}

export async function forgetNoDitto(cliqId, platform) {
  if (negatives.delete(`${cliqId}|${platform}`)) await flushNeg();
}
