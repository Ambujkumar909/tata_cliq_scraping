/**
 * Human verdicts — the audit layer's memory, and what the matcher learns from.
 *
 * A reviewer marks a doubtful pair SAME or DIFFERENT. That verdict is then:
 *   1. binding for that exact pair: SAME pins it as a human-verified ditto,
 *      DIFFERENT means it is never proposed again;
 *   2. training data: the ditto thresholds are re-derived from every verdict
 *      that carries a garment score (see learnedThresholds()).
 *
 * Stored as one JSON file under CACHE_DIR, not in Redis: these are labels a
 * person spent time on, and they must never expire with a cache TTL.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DITTO_MIN, DITTO_MIN_LABEL_CONFLICT } from '../lib/garmentsim.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'verdicts.json');

/**
 * The identity of a competitor listing. Ajio's search "code" is a size-level
 * SKU (469765305003) that changes with stock, while the listing is its URL
 * code (469765305_white): on a re-run a reviewer-confirmed pair came back for
 * review, and a rejected one could have, under another size's code.
 * `cand` is a candidate/product/registry entry ({ id, url }) or a bare id.
 */
export function listingKey(platform, cand) {
  const id = cand && typeof cand === 'object' ? cand.id : cand;
  const code = platform === 'ajio' && cand && typeof cand === 'object' ? /\/p\/([A-Za-z0-9_-]+)/.exec(String(cand.url || ''))?.[1] : null;
  return code ? code.toLowerCase() : String(id);
}

// key: `${cliqId}|${platform}|${candidateId}`
const verdicts = new Map();
const byListing = new Map(); // `${cliqId}|${platform}|${listing}` -> verdict
// CLIQ lists each size of a style as its own listing with the same photos, so
// a verdict on one listing is the verdict for its siblings: without this a
// look-alike rejected on two sizes came straight back on the other two.
const byPhoto = new Map(); // `${photo}|${platform}|${candidateId}` -> verdict
const index = (v) => {
  v.listing ??= listingKey(v.platform, { id: v.candidateId, url: v.candidate?.url });
  byListing.set(`${v.cliqId}|${v.platform}|${v.listing}`, v);
  if (v.photo) byPhoto.set(`${v.photo}|${v.platform}|${v.listing}`, v);
};
try {
  if (existsSync(FILE)) for (const v of JSON.parse(readFileSync(FILE, 'utf8'))) { verdicts.set(key(v), v); index(v); }
} catch (err) {
  console.warn('[verdicts] could not read', FILE, err.message);
}

function key(v) { return `${v.cliqId}|${v.platform}|${v.candidateId}`; }

let writing = Promise.resolve();
function flush() {
  writing = writing.then(async () => {
    mkdirSync(DIR, { recursive: true });
    const tmp = `${FILE}.tmp`;
    await writeFile(tmp, JSON.stringify([...verdicts.values()], null, 1), 'utf8');
    await rename(tmp, FILE);
  }).catch((err) => console.warn('[verdicts] write failed:', err.message));
  return writing;
}

/** This listing's verdict on the candidate, or (given the listing's hero `photo`) a sibling listing's. */
export function getVerdict(cliqId, platform, cand, photo = null) {
  const listing = listingKey(platform, cand);
  return byListing.get(`${cliqId}|${platform}|${listing}`) || (photo && byPhoto.get(`${photo}|${platform}|${listing}`)) || null;
}

/** Verdicts recorded before photos were kept learn theirs from the saved comparisons. */
export async function tagVerdictPhotos(comparisons) {
  let tagged = 0;
  for (const v of verdicts.values()) {
    const photo = v.photo ? null : comparisons.get(v.cliqId)?.anchor?.image;
    if (photo) { v.photo = photo; index(v); tagged++; }
  }
  if (tagged) await flush();
  return tagged;
}

/** Record a reviewer's decision. `verdict`: 'same' | 'different'. */
export async function recordVerdict({ cliqId, platform, candidateId, verdict, garmentScore = null, labelConflict = false, candidate = null, by = null, proof = null, photo = null }) {
  if (!cliqId || !platform || !candidateId || !['same', 'different'].includes(verdict)) {
    throw Object.assign(new Error('cliqId, platform, candidateId and verdict (same|different) are required'), { status: 400 });
  }
  const v = {
    cliqId, platform, candidateId: String(candidateId), verdict, photo,
    listing: listingKey(platform, { id: candidateId, url: candidate?.url }),
    garmentScore: typeof garmentScore === 'number' ? garmentScore : null,
    labelConflict: Boolean(labelConflict),
    // What the engine had decided for this pair, and on which evidence: only
    // a DIFFERENT on a pair the plain shape gate auto-verified is that gate's
    // mistake (see learnedThresholds()).
    proof, // { level, via, mrpGap, dE } | null
    candidate, // title/url/image snapshot, so the audit trail stays readable
    by, // who decided: every verdict trains the gate, so it must be attributable
    at: new Date().toISOString(),
  };
  verdicts.set(key(v), v);
  index(v);
  await flush();
  return v;
}

export const listVerdicts = () => [...verdicts.values()];

/**
 * Self-learning thresholds.
 *
 * The gate sits just above the highest score at which it was ever WRONG: a
 * pair it auto-verified on plain shape, at the same list price, that a human
 * then called DIFFERENT. A DIFFERENT on a pair the engine had only queued for
 * review is the queue working, not the gate failing — counting those (as this
 * once did) let one frame-only look-alike at 0.9499 and a bedsheet lift the
 * gate to 0.96, which would have sent 17 of 17 correct auto-matched styles
 * under it to review. Pairs proven another way (same photo, gate rescue, a
 * different MRP, a colour shift) answer to their own audited bars. Under MIN_LABELS scored
 * verdicts it is the audited default, untouched. After that it may only
 * TIGHTEN, never drop below the audited default: loosening the gate is a code
 * change backed by an audit, never something reviewer clicks (or a stolen
 * login) can do.
 */
const MIN_LABELS = 20;
const gateMistake = (v) => v.proof?.level === 'verified' && !v.proof.via && !(v.proof.mrpGap > 0.005) && !(v.proof.dE > 6);
const MARGIN = 0.01;
const CEIL = 0.98;
export function learnedThresholds() {
  const scored = listVerdicts().filter((v) => v.garmentScore != null);
  const derive = (rows, base) => {
    if (rows.length < MIN_LABELS) return base;
    const negatives = rows.filter((v) => v.verdict === 'different' && gateMistake(v)).map((v) => v.garmentScore);
    const line = Number((Math.max(-1, ...negatives) + MARGIN).toFixed(4));
    return Math.min(CEIL, Math.max(base, line));
  };
  return {
    agree: derive(scored.filter((v) => !v.labelConflict), DITTO_MIN),
    conflict: derive(scored.filter((v) => v.labelConflict), DITTO_MIN_LABEL_CONFLICT),
    labels: scored.length,
  };
}
