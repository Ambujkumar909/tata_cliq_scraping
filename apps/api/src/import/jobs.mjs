/**
 * Bulk import jobs — thousands of pasted links, processed in the background.
 *
 * A single comparison costs ~5s of scraping and image hashing, so a 5,000-row
 * sheet is a multi-hour job, not a request. That shapes everything here:
 *
 *   - The upload returns a job id immediately; the work happens after.
 *   - Progress is persisted, so a browser refresh (or a redeploy) does not lose
 *     the run. A job left 'running' when the process died is requeued on boot.
 *   - Every row is isolated: one dead product id must not abort 4,999 others.
 *   - Cache first. Re-uploading last week's sheet should mostly replay saved
 *     comparisons rather than re-scrape a storefront we already asked.
 *   - Bounded concurrency, because the constraint is Myntra's and Ajio's
 *     patience, not our CPU.
 */
import { store } from '../store.mjs';
import { suggestDitto } from '../matching/registry.mjs';
import { matchAnchor } from '../matching/matcher.mjs';
import { gatewayReadyIn } from '../sources/myntra.mjs';
import { currentUser, asSystem } from '../auth/context.mjs';
import { can } from '../auth/policy.mjs';
import { completeness } from '../export/fields.mjs';
import { isProven, notChecked, outcomeOf } from '../matching/proof.mjs';

import { resolveOrFetchAnchor, anchorErrorMessage } from '../lib/anchor.mjs';
import { persistence } from '../cache/persistence.mjs';
import { config } from '../config.mjs';

const RETRY_BUDGET_MS = Number(process.env.SWEEP_RETRY_BUDGET_MIN || 20) * 60 * 1000;

// The counter each result adds to. Together with `failed` they add up to `done`.
const COUNTER = { matched: 'matched', review: 'review', no_match: 'noMatch', not_checked: 'notChecked' };
const count = (job, status, by) => { const k = COUNTER[status]; if (k) job[k] = (job[k] ?? 0) + by; };

/** The totals, from the results themselves: a crash can fall between a result and its count. */
function recount(job) {
  for (const k of [...Object.values(COUNTER), 'failed']) job[k] = 0;
  for (const i of job.items) { count(job, i.status, 1); if (i.status === 'error') job.failed++; }
  job.done = job.items.filter((i) => i.state !== 'pending').length;
}

// This many products in a row without an answer from one shop, and the run
// pauses: going on would spend the sheet on a shop that is refusing.
const PAUSE_AFTER = Number(process.env.IMPORT_PAUSE_AFTER || 25);
const WAIT_H = [1, 2, 4];
const SHOP = { myntra: 'Myntra', ajio: 'Ajio' };

const newId = () =>
  `imp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Competitor product id out of a supplied hint URL, for agreement checking. */
function hintId(platform, url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (platform === 'myntra') return u.pathname.match(/\/(\d+)\/buy/)?.[1] || null;
    if (platform === 'ajio') return u.pathname.match(/\/p\/(\w+)/)?.[1] || null;
  } catch { /* not a URL */ }
  return null;
}

class ImportJobs {
  constructor() {
    this.jobs = new Map(); // id -> job
    this.running = new Set(); // job ids with an active worker loop
  }

  /** Replay saved jobs, and restart anything the last process died mid-way. */
  async init() {
    for (const job of await persistence.loadJobs()) this.jobs.set(job.id, job);
    const stalled = [...this.jobs.values()].filter((j) => j.status === 'running' || j.status === 'queued');
    for (const job of stalled) {
      job.status = 'queued';
      job.note = 'Continued after a restart.';
      recount(job);
      this.start(job.id);
    }
    if (this.jobs.size) {
      console.log(`[import] ${this.jobs.size} jobs restored${stalled.length ? `, ${stalled.length} resumed` : ''}`);
    }
  }

  create({ filename, parsed, fresh = false }) {
    const by = currentUser();
    const job = {
      id: newId(),
      filename,
      // Whose job this is: only they and admins see it (get/list below).
      createdBy: by?.id ?? null,
      createdByName: by?.name ?? null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      status: 'queued',
      rowsScanned: parsed.rowsScanned,
      linksFound: parsed.linksFound,
      duplicates: parsed.duplicates,
      warnings: parsed.warnings ?? [],
      total: parsed.total,
      done: 0,
      matched: 0,
      noMatch: 0,
      review: 0,
      notChecked: 0,
      failed: 0,
      fromCache: 0,
      hintAgreed: 0,
      hintDisagreed: 0,
      concurrency: config.importConcurrency,
      // Re-check: run the engine again instead of replaying saved comparisons.
      // Proven pairs are still found first (their fast lane); "different" verdicts still hold.
      fresh: Boolean(fresh),
      items: parsed.items.map((i) => ({
        id: i.id,
        sheet: i.sheet,
        row: i.row,
        sourceRows: i.sourceRows,
        hints: i.hints,
        state: 'pending', // pending | done | error
        status: null, // matched | review | no_match | not_checked | error
        error: null,
        cached: false,
        agreement: null, // agreed | disagreed | null (no hint)
      })),
    };
    this.jobs.set(job.id, job);
    this._persist(job);
    return job;
  }

  /** A job is its creator's: others (bar admins) are told it does not exist. */
  _visible(job) {
    const u = currentUser();
    return Boolean(job) && (!u || can(u, 'import:all') || job.createdBy === u.id);
  }

  get(id) {
    const job = this.jobs.get(id);
    return this._visible(job) ? job : null;
  }

  /** Newest first. Items are stripped — the list view never needs 10k rows. */
  list({ limit = 20 } = {}) {
    const mine = [...this.jobs.values()].filter((j) => this._visible(j));
    const jobs = mine
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, limit)
      // rechecking: listings whose sweep a platform cut short, queued for the retry pass.
      .map(({ items, ...j }) => ({ ...j, pending: items.filter((i) => i.state === 'pending').length, rechecking: items.filter((i) => i.sweepIncomplete).length }));
    return { total: mine.length, jobs };
  }

  /** The products of a job, for filtering by upload. */
  productsOf(id) {
    const job = this.jobs.get(id);
    if (!job) return new Set();
    if (!this._products) this._products = new WeakMap();
    if (!this._products.has(job)) this._products.set(job, new Set(job.items.map((i) => i.id)));
    return this._products.get(job);
  }

  cancel(id) {
    const job = this.get(id);
    if (!job) return null;
    if (job.status === 'running' || job.status === 'queued') {
      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
      this._persist(job);
    }
    return job;
  }

  /** An import is at work, so other background work waits. */
  active() { return this.running.size > 0; }

  /**
   * A run that paused because a shop refused goes on by itself: after one, two
   * and four hours it asks that shop again, and after that it finishes without
   * it. The products it had no answer for say so, and are looked at again later.
   */
  retryPaused(now = Date.now()) {
    for (const job of this.jobs.values()) {
      if (job.status !== 'paused' || !job.pausedFor) continue;
      const n = job.pauses ?? 1;
      if (now < Date.parse(job.pausedAt ?? 0) + (WAIT_H[n - 1] ?? 0) * 3600_000) continue;
      if (n > WAIT_H.length) job.goOnWithout = [...new Set([...(job.goOnWithout ?? []), job.pausedFor])];
      job.pausedFor = null;
      job.resumesAt = null;
      job.status = 'queued';
      job.note = null;
      this.start(job.id);
    }
  }

  /** Re-queue a stopped, paused or finished job for whatever has no answer yet. */
  resume(id) {
    const job = this.get(id);
    if (!job) return null;
    // Nothing left to start on: products a shop did not answer for get another try.
    if (!job.items.some((i) => i.state === 'pending') && !this.running.has(id)) {
      for (const i of job.items) if (i.status === 'not_checked') { count(job, i.status, -1); job.done--; i.state = 'pending'; i.status = null; }
    }
    // Going on after a pause is a decision to go on without that shop.
    if (job.pausedFor) { job.goOnWithout = [...new Set([...(job.goOnWithout ?? []), job.pausedFor])]; job.pausedFor = null; }
    if (job.items.some((i) => i.state === 'pending')) {
      job.status = 'queued';
      job.note = null;
      job.finishedAt = null;
      this.start(id);
    }
    return job;
  }

  /**
   * Kick off (or resume) processing. Returns immediately — the worker loop runs
   * detached, and progress is read back through get().
   */
  start(id) {
    const job = this.jobs.get(id);
    if (!job || this.running.has(id)) return job;
    if (['done', 'cancelled', 'paused'].includes(job.status)) return job;

    this.running.add(id);
    job.status = 'running';
    job.startedAt = job.startedAt || new Date().toISOString();

    // The job runs as the system: it compares every listing it was given, not
    // through the uploader's brand/category view (their export applies that).
    asSystem(() => this._run(job))
      .catch((err) => {
        job.status = 'failed';
        job.error = 'The import stopped unexpectedly. Resume it to continue.';
        console.error('[import] job failed:', err);
      })
      .finally(() => {
        this.running.delete(id);
        // Stopped and resumed before the workers had noticed: they carried on,
        // or left rows that a new run now takes up.
        if (job.status === 'queued') {
          if (job.items.some((i) => i.state === 'pending')) { this.start(id); return; }
          job.status = 'done';
        }
        if (job.status !== 'paused') job.finishedAt = job.finishedAt || new Date().toISOString();
        if (job.status === 'running') {
          job.status = job.items.some((i) => i.state === 'pending') ? 'cancelled' : 'done';
        }
        this._persist(job, true);
        console.log(
          `[import] ${job.id} ${job.status} — ${job.matched} matched, ${job.review ?? 0} to review, ${job.noMatch} no match, ${job.notChecked ?? 0} not checked, ` +
            `${job.failed} failed, ${job.fromCache} from cache`,
        );
      });

    return job;
  }

  /** Bounded-concurrency worker pool over the job's pending items. */
  async _run(job) {
    const queue = job.items.filter((i) => i.state === 'pending');
    const silent = { myntra: [], ajio: [] }; // the latest products each shop did not answer for
    let cursor = 0;
    let sinceFlush = 0;

    const worker = async () => {
      while (cursor < queue.length) {
        // Re-read status each iteration so a cancel takes effect promptly
        // rather than at the end of the sheet.
        if (job.status === 'cancelled' || job.status === 'paused') return;
        const item = queue[cursor++];
        await this._processItem(job, item, { fresh: job.fresh });
        job.done++;
        if (item.state === 'done' && !item.cached) this._pauseIfRefused(job, item, silent);
        // Checkpoint periodically: often enough that a crash costs little,
        // rarely enough that a 10k job is not 10k cache writes.
        if (++sinceFlush >= 25) { sinceFlush = 0; this._persist(job); }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(job.concurrency, queue.length || 1) }, worker),
    );

    // The exact-MRP sweep is what makes sure a twin near CLIQ's MRP is seen.
    // Where Myntra throttled us mid-sweep, "no ditto" was not established, so
    // those listings are compared again once the gateway has cooled down,
    // before the job is called done. Only those listings, never the whole
    // file, and again only the ones still failing, pass after pass. Each retry
    // is patient (the sweep waits out a throttle and resumes) and runs one
    // listing at a time. Bounded: when the platform keeps limiting us
    // (measured: refused again at every cooldown for 45 minutes), waiting
    // longer finds nothing; the rest stay marked "not fully checked".
    const deadline = Date.now() + RETRY_BUDGET_MS;
    if (job.status === 'paused') return;
    let pending = job.items.filter((i) => i.sweepIncomplete);
    job.sweepRetried = 0;
    while (pending.length && job.status !== 'cancelled' && Date.now() < deadline) {
      const wait = gatewayReadyIn();
      if (wait) await new Promise((r) => setTimeout(r, Math.min(wait + 1000, Math.max(0, deadline - Date.now()))));
      for (const item of pending) {
        if (['cancelled', 'paused'].includes(job.status) || Date.now() > deadline) break;
        count(job, item.status, -1);
        await this._processItem(job, item, { fresh: true, patient: true });
        job.sweepRetried++;
      }
      pending = pending.filter((i) => i.sweepIncomplete);
    }
    job.sweepIncomplete = job.items.filter((i) => i.sweepIncomplete).length;
    // The run's closing count: what is filled in, and why the rest is not.
    if (job.status === 'running') job.completeness = completeness(job.items.map((i) => store.getComparison(i.id)));
  }

  /** A shop that stopped answering pauses the run; the products it cost go back in the queue. */
  _pauseIfRefused(job, item, silent) {
    for (const shop of Object.keys(silent)) {
      const reason = item.reasons?.[shop];
      if (reason !== 'blocked' && reason !== 'shop_unreachable') { silent[shop] = []; continue; }
      silent[shop].push(item);
      if (silent[shop].length < PAUSE_AFTER || job.status !== 'running' || job.goOnWithout?.includes(shop)) continue;
      for (const i of silent[shop]) { count(job, i.status, -1); job.done--; i.state = 'pending'; i.status = null; delete i.reasons; }
      job.status = 'paused';
      job.pausedFor = shop;
      job.pausedAt = new Date().toISOString();
      job.pauses = (job.pauses ?? 0) + 1;
      const hours = WAIT_H[job.pauses - 1];
      job.resumesAt = new Date(Date.now() + (hours ?? 0) * 3600_000).toISOString();
      job.note = `Paused: ${SHOP[shop]} did not answer for ${PAUSE_AFTER} products in a row. ${hours ? `It tries again by itself in ${hours} ${hours === 1 ? 'hour' : 'hours'}` : 'It goes on without it in a minute'}, or resume now to go on without it.`;
      this._persist(job, true);
      return;
    }
  }

  async _processItem(job, item, { fresh = false, patient = false } = {}) {
    try {
      const res = await resolveOrFetchAnchor(item.id);
      if (!res.ok) {
        item.state = 'error';
        item.status = 'error';
        item.error = anchorErrorMessage(item.id, res.reason);
        job.failed++;
        return;
      }
      const anchor = res.anchor;
      item.brand = anchor.brand;
      item.title = anchor.title;

      // Cache first — a comparison still inside its TTL is a replay, not a scrape.
      let cmp = fresh ? null : await store.getFreshComparison(item.id);
      if (cmp) {
        item.cached = true;
        job.fromCache++;
      } else {
        // A competitor URL in the sheet is a listing to look at first (and
        // still to prove), not just something to compare the answer with.
        for (const [platform, url] of Object.entries(item.hints || {})) {
          if (platform === 'myntra' || platform === 'ajio') await suggestDitto(item.id, platform, url, anchor.image);
        }
        cmp = await matchAnchor(anchor, {
          minScore: config.matchMinScore,
          strictSku: config.strictSku,
          patient,
        });
        store.setComparison(item.id, cmp);
      }

      // An imported product is a compared product, so it belongs in the recent
      // strip alongside pasted links. The strip is capped at `recentLimit`, so
      // a 10k import surfaces its most recent rows rather than 10k cards.
      store.markRecent(item.id);

      // One clear result per product: matched, review (found, not proven),
      // no_match (every shop answered, none sells it) or not_checked.
      const matchedCount = cmp.summary?.matchedCount ?? 0;
      // A platform with no proven twin whose sweep was cut short (see _run).
      item.sweepIncomplete = Object.values(cmp.competitors || {}).some((m) => m?.timing?.sweepIncomplete
        && !isProven(m)) || undefined;
      item.state = 'done';
      item.status = outcomeOf(cmp.competitors);
      item.reasons = Object.fromEntries(Object.entries(cmp.competitors || {}).filter(([, m]) => notChecked(m)).map(([p, m]) => [p, m.status === 'blocked' ? 'blocked' : m.status === 'error' ? (m.reason === 'shop_unreachable' ? 'shop_unreachable' : 'internal_error') : 'not_fully_checked']));
      if (!Object.keys(item.reasons).length) delete item.reasons;
      item.matchedCount = matchedCount;
      item.prices = cmp.summary?.prices ?? {};
      count(job, item.status, 1);

      // Did the engine independently land on the URL the sheet supplied?
      this._checkHints(job, item, cmp);
    } catch (err) {
      item.state = 'error';
      item.status = 'error';
      console.error(`[import] ${job.id} ${item.id}:`, err);
      item.error = 'This product could not be compared. Run it again.';
      job.failed++;
    }
  }

  /**
   * Compare our match against any competitor URL the sheet named.
   *
   * This is free evidence: the client's own sheet is ground truth, so a
   * disagreement is a matcher bug worth seeing, and an agreement is proof the
   * engine works on their data rather than ours.
   */
  _checkHints(job, item, cmp) {
    const platforms = Object.keys(item.hints || {}).filter((p) => p === 'myntra' || p === 'ajio');
    if (!platforms.length) return;

    let agreed = null;
    for (const p of platforms) {
      const expected = hintId(p, item.hints[p]);
      const got = cmp.competitors?.[p];
      if (!expected || !isProven(got) || !got.product?.id) continue;
      const same = String(got.product.id) === String(expected);
      agreed = agreed === false ? false : same;
    }
    if (agreed === null) return;
    item.agreement = agreed ? 'agreed' : 'disagreed';
    if (agreed) job.hintAgreed++;
    else job.hintDisagreed++;
  }

  _persist(job, immediate = false) {
    persistence.saveJob(job, immediate).catch(() => {});
  }
}

export const importJobs = new ImportJobs();
