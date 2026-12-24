/**
 * Durable comparison cache.
 *
 * A live match costs several scrapes (CLIQ PDP + Myntra + Ajio search and
 * detail tiers) and a few seconds of image hashing, so a comparison that has
 * already been computed must survive an API restart, a container rebuild and a
 * redeploy — not just the lifetime of one process.
 *
 * Storage is Redis when reachable (the compose stack already runs it on a named
 * volume, and per-key TTLs expire stale prices without a sweeper), falling back
 * to a JSON snapshot on disk so `npm run dev` without docker still persists.
 * Both are strictly a cache: losing them costs time, never correctness.
 */
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createClient } from 'redis';
import { config } from '../config.mjs';
import { writeDurable, keepAside } from '../lib/durable.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Separate from data/, which holds the build-time catalog: the cache is
// mutable runtime state and gets its own volume in docker.
const CACHE_DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const SNAPSHOT = resolve(CACHE_DIR, 'comparison-cache.json');

const PREFIX = 'pricelens';
const CMP_KEY = (fp, id) => `${PREFIX}:cmp:${fp}:${id}`;
const ANCHOR_KEY = (id) => `${PREFIX}:anchor:${id}`;
// Not fingerprinted: "this was looked up recently" is a fact about the user's
// session, not a verdict the matcher produced, so a matcher change must not
// wipe the strip.
const RECENT_KEY = (id) => `${PREFIX}:recent:${id}`;
// Likewise for import jobs: a job records what the user uploaded and how far it
// got, which stays true across a matcher change.
const JOB_KEY = (id) => `${PREFIX}:job:${id}`;

/**
 * Cached results are only reusable while the inputs that produced them hold.
 * The fingerprint pins the matcher's identity rules AND its tuning knobs, so
 * flipping STRICT_SKU or MATCH_MIN_SCORE re-matches instead of serving verdicts
 * the current configuration would never have reached. Bump MATCHER_VERSION
 * whenever matcher/evidence logic changes in a way that alters verdicts.
 */
// v5: anchor gender comes from the CLIQ PDP (gender field / breadcrumb) instead
// of the category code's first letter. That changes which candidates survive the
// gender gate and what is sent to the competitor search, so every v4 comparison
// is a verdict the current engine would not necessarily reach — orphan them.
//
// v6: the comparison now carries sizes (with live per-size stock), the size
// guide, the full image gallery, seller rating and review count. Verdicts are
// unchanged, but a v5 record simply has no such fields — replaying one would
// render those report rows permanently blank and read as a broken feature
// rather than as missing data. Orphaning them re-scrapes once and fills them in.
//
// v7: comparisons now carry the cross-platform size-chart matrix (per-size
// measurements from every platform, with mismatches flagged). Same reasoning as
// v6 — verdicts are unchanged, but a v6 record has no `sizeChart`, so replaying
// one renders the new section permanently empty. Orphan them.
//
// v8: every matched competitor now carries a garment-identity `verification`
// (verified / review / human), and look-alikes that fail it are no longer
// reported as matches at all. v7 records were decided without it — orphan them.
export const MATCHER_VERSION = 'v8';
export const fingerprint = () =>
  `${MATCHER_VERSION}-s${config.strictSku ? 1 : 0}-m${String(config.matchMinScore).replace('.', '')}`;

/** A saved comparison older than the TTL is stale: prices move. */
export const isFresh = (cmp) => {
  if (!cmp?.matchedAt) return false;
  const age = Date.now() - new Date(cmp.matchedAt).getTime();
  return Number.isFinite(age) && age >= 0 && age < config.reportTtlHours * 3600_000;
};

export const ageHours = (cmp) =>
  cmp?.matchedAt ? (Date.now() - new Date(cmp.matchedAt).getTime()) / 3600_000 : null;

class Persistence {
  constructor() {
    this.redis = null;
    this.backend = 'none'; // 'redis' | 'file' | 'none'
    this.snapshot = new Map(); // id -> cmp        (file backend only)
    this.anchors = new Map(); // id -> anchor      (file backend only)
    this.recents = new Map(); // id -> searchedAt  (file backend only)
    this.jobs = new Map(); // id -> import job   (file backend only)
    this.flushTimer = null;
    this.writes = 0;
  }

  /**
   * Never throws and never blocks startup: an unreachable Redis degrades to the
   * file snapshot, and an unwritable disk degrades to memory-only. A cache that
   * takes the API down with it would be worse than no cache.
   */
  async init() {
    const url = process.env.REDIS_URL;
    if (url) {
      try {
        const client = createClient({
          url,
          socket: { connectTimeout: 3000, reconnectStrategy: (n) => (n > 5 ? false : Math.min(n * 200, 2000)) },
        });
        // Post-connect errors (server restart, network blip) must not crash the
        // process — the reconnect strategy handles recovery.
        client.on('error', (err) => {
          if (this.backend === 'redis') console.warn('[cache] redis error:', err.message);
        });
        await client.connect();
        await client.ping();
        this.redis = client;
        this.backend = 'redis';
        console.log(`[cache] redis connected — comparisons persist for ${config.reportTtlHours}h`);
        return;
      } catch (err) {
        console.warn(`[cache] redis unavailable (${err.message}) — falling back to file snapshot`);
      }
    }
    await this._loadSnapshot();
    this.backend = 'file';
    console.log(`[cache] file snapshot at ${SNAPSHOT} (${this.snapshot.size} entries)`);
  }

  async _loadSnapshot() {
    if (!existsSync(SNAPSHOT)) return;
    try {
      const raw = JSON.parse(await readFile(SNAPSHOT, 'utf8'));
      // Read before the fingerprint gate: recency survives a matcher change
      // because it says nothing about how a product was matched, only that
      // someone looked it up. Expiry is applied on read.
      for (const [id, at] of Object.entries(raw.recents || {})) this.recents.set(id, at);
      for (const [id, job] of Object.entries(raw.jobs || {})) this.jobs.set(id, job);
      if (raw.fingerprint !== fingerprint()) {
        console.log('[cache] snapshot fingerprint changed — discarding stale comparisons');
        return;
      }
      for (const [id, cmp] of Object.entries(raw.comparisons || {})) this.snapshot.set(id, cmp);
      for (const [id, a] of Object.entries(raw.anchors || {})) this.anchors.set(id, a);
    } catch (err) {
      console.warn('[cache] snapshot unreadable — starting cold:', err.message, '| kept at', keepAside(SNAPSHOT));
    }
  }

  /**
   * Debounced so a batch match writes once, not once per product. The file is
   * written whole, so with thousands of results the wait grows with the time a
   * write takes: saving never uses more than about a tenth of the run.
   */
  _scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush().catch((err) => console.warn('[cache] snapshot write failed:', err.message));
    }, Math.max(2000, (this.flushMs ?? 0) * 10));
    this.flushTimer.unref?.();
  }

  /** One write at a time: two of them share a temporary file, and the slower would leave half of each. */
  flush() {
    this._writing = (this._writing ?? Promise.resolve()).catch(() => {}).then(() => this._write());
    return this._writing;
  }

  async _write() {
    if (this.backend !== 'file') return;
    if (!this.snapshot.size && !this.anchors.size && !this.recents.size && !this.jobs.size) return;
    await mkdir(CACHE_DIR, { recursive: true });
    const t0 = Date.now();
    const body = JSON.stringify({
      fingerprint: fingerprint(),
      savedAt: new Date().toISOString(),
      comparisons: Object.fromEntries(this.snapshot),
      anchors: Object.fromEntries(this.anchors),
      recents: Object.fromEntries(this.recents),
      jobs: Object.fromEntries(this.jobs),
    });
    await writeDurable(SNAPSHOT, body);
    this.flushMs = Date.now() - t0;
  }

  // ── Comparisons ────────────────────────────────────────────────
  async save(id, cmp) {
    this.writes++;
    if (this.backend === 'redis') {
      try {
        await this.redis.set(CMP_KEY(fingerprint(), id), JSON.stringify(cmp), {
          EX: Math.round(config.reportTtlHours * 3600),
        });
      } catch (err) {
        console.warn('[cache] save failed:', err.message);
      }
      return;
    }
    this.snapshot.set(id, cmp);
    this._scheduleFlush();
  }

  async load(id) {
    if (this.backend === 'redis') {
      try {
        const raw = await this.redis.get(CMP_KEY(fingerprint(), id));
        return raw ? JSON.parse(raw) : null;
      } catch (err) {
        console.warn('[cache] load failed:', err.message);
        return null;
      }
    }
    return this.snapshot.get(id) || null;
  }

  /**
   * Warm the in-memory store on boot so the catalog grid shows its comparison
   * badges immediately. Bounded, but never under the largest import: lists,
   * counts and an import's Excel are read from memory, so a result left out
   * here would be missing from all of them.
   */
  async hydrate({ limit = Math.max(5000, config.importMaxRows * 2) } = {}) {
    const out = [];
    if (this.backend === 'redis') {
      try {
        const prefix = CMP_KEY(fingerprint(), '');
        const keys = [];
        for await (const key of this.redis.scanIterator({ MATCH: `${prefix}*`, COUNT: 500 })) {
          keys.push(key);
          if (keys.length >= limit) break;
        }
        for (let i = 0; i < keys.length; i += 200) {
          const chunk = keys.slice(i, i + 200);
          const vals = await this.redis.mGet(chunk);
          for (const raw of vals) {
            if (!raw) continue;
            try {
              const cmp = JSON.parse(raw);
              if (cmp?.anchor?.id) out.push(cmp);
            } catch { /* skip corrupt entry */ }
          }
        }
      } catch (err) {
        console.warn('[cache] hydrate failed:', err.message);
      }
      return out;
    }
    for (const cmp of this.snapshot.values()) {
      if (out.length >= limit) break;
      if (cmp?.anchor?.id) out.push(cmp);
    }
    return out;
  }

  // ── Ad-hoc anchors ─────────────────────────────────────────────
  // A product pasted as a URL lives only in memory, so without this its saved
  // report would 404 after a restart — the id would resolve to nothing.
  async saveAnchor(anchor) {
    if (!anchor?.id) return;
    if (this.backend === 'redis') {
      try {
        await this.redis.set(ANCHOR_KEY(anchor.id), JSON.stringify(anchor), {
          EX: Math.round(Math.max(config.reportTtlHours, 24 * 30) * 3600),
        });
      } catch (err) {
        console.warn('[cache] anchor save failed:', err.message);
      }
      return;
    }
    this.anchors.set(anchor.id, anchor);
    this._scheduleFlush();
  }

  async loadAnchor(id) {
    if (this.backend === 'redis') {
      try {
        const raw = await this.redis.get(ANCHOR_KEY(id));
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    }
    return this.anchors.get(id) || null;
  }

  // ── Recent searches ────────────────────────────────────────────
  /**
   * Remember that a product was looked up, so it can be pinned to the top of
   * the catalog for the next two days.
   *
   * Only the timestamp is stored — the product itself is already durable, as a
   * catalog entry or as a saved ad-hoc anchor. Re-recording the same id simply
   * moves it back to the front, which is what "recent" has to mean.
   */
  async saveRecent(id, searchedAt = new Date().toISOString()) {
    if (!id) return;
    if (this.backend === 'redis') {
      try {
        await this.redis.set(RECENT_KEY(id), searchedAt, {
          EX: Math.round(config.recentTtlHours * 3600),
        });
      } catch (err) {
        console.warn('[cache] recent save failed:', err.message);
      }
      return;
    }
    this.recents.set(id, searchedAt);
    this._scheduleFlush();
  }

  /**
   * Every id looked up inside the TTL, as `[id, searchedAt]`.
   *
   * Redis expires its own keys; the file backend has no sweeper, so entries
   * past the window are dropped here — and pruned from the map, or a laptop
   * left running for a month accumulates a snapshot of things nobody would
   * call recent.
   */
  async recentIds() {
    const cutoff = Date.now() - config.recentTtlHours * 3600_000;
    const live = ([, at]) => {
      const t = new Date(at).getTime();
      return Number.isFinite(t) && t >= cutoff;
    };

    if (this.backend === 'redis') {
      try {
        const keys = [];
        for await (const key of this.redis.scanIterator({ MATCH: `${RECENT_KEY('')}*`, COUNT: 500 })) keys.push(key);
        if (!keys.length) return [];
        const vals = await this.redis.mGet(keys);
        return keys
          .map((key, i) => [key.slice(RECENT_KEY('').length), vals[i]])
          .filter(([id, at]) => id && at)
          .filter(live);
      } catch (err) {
        console.warn('[cache] recent load failed:', err.message);
        return [];
      }
    }

    const out = [];
    for (const entry of [...this.recents.entries()]) {
      if (live(entry)) out.push(entry);
      else this.recents.delete(entry[0]);
    }
    return out;
  }

  async forgetRecent(id) {
    if (this.backend === 'redis') {
      try {
        await this.redis.del(RECENT_KEY(id));
      } catch { /* best effort */ }
      return;
    }
    if (this.recents.delete(id)) this._scheduleFlush();
  }

  // ── Import jobs ────────────────────────────────────────────────
  /**
   * Save a bulk-import job.
   *
   * Debounced by default: a running job checkpoints every 25 rows, and a job
   * document carrying 10k items is far too big to rewrite on each one. Passing
   * `immediate` forces the write that matters — the one when the job ends.
   */
  async saveJob(job, immediate = false) {
    if (!job?.id) return;
    if (!immediate) {
      this._pendingJobs = this._pendingJobs || new Map();
      this._pendingJobs.set(job.id, job);
      if (this._jobTimer) return;
      this._jobTimer = setTimeout(() => {
        this._jobTimer = null;
        const pending = [...(this._pendingJobs?.values() || [])];
        this._pendingJobs?.clear();
        for (const j of pending) this.saveJob(j, true).catch(() => {});
      }, 3000);
      this._jobTimer.unref?.();
      return;
    }

    if (this.backend === 'redis') {
      try {
        await this.redis.set(JOB_KEY(job.id), JSON.stringify(job), {
          EX: Math.round(config.importJobTtlHours * 3600),
        });
      } catch (err) {
        console.warn('[cache] job save failed:', err.message);
      }
      return;
    }
    this.jobs = this.jobs || new Map();
    this.jobs.set(job.id, job);
    this._scheduleFlush();
  }

  async loadJobs({ limit = 50 } = {}) {
    const out = [];
    if (this.backend === 'redis') {
      try {
        const keys = [];
        for await (const key of this.redis.scanIterator({ MATCH: `${JOB_KEY('')}*`, COUNT: 200 })) {
          keys.push(key);
          if (keys.length >= limit) break;
        }
        if (!keys.length) return [];
        for (const raw of await this.redis.mGet(keys)) {
          if (!raw) continue;
          try { out.push(JSON.parse(raw)); } catch { /* skip corrupt */ }
        }
      } catch (err) {
        console.warn('[cache] job load failed:', err.message);
      }
      return out;
    }
    for (const job of (this.jobs || new Map()).values()) out.push(job);
    return out.slice(0, limit);
  }

  async stats() {
    let stored = null;
    if (this.backend === 'redis') {
      try {
        let n = 0;
        for await (const _ of this.redis.scanIterator({ MATCH: `${CMP_KEY(fingerprint(), '')}*`, COUNT: 500 })) n++;
        stored = n;
      } catch { /* leave null */ }
    } else if (this.backend === 'file') {
      stored = this.snapshot.size;
    }
    return { backend: this.backend, stored, ttlHours: config.reportTtlHours, fingerprint: fingerprint() };
  }

  async close() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    await this.flush().catch(() => {});
    if (this.redis) await this.redis.quit().catch(() => {});
  }
}

export const persistence = new Persistence();
