/**
 * The work PriceLens does by itself, so a person only reviews.
 *
 *   prices   products with a proven match whose price is out of date are read again
 *   matches  products a shop did not answer for, and products with no match for
 *            RECHECK_DAYS, are searched again
 *   charts   products whose Myntra page, the source of the size chart, could
 *            not be read are read again
 *
 * One product at a time, at the app's own request pace, after any import that is
 * running. When a shop refuses PAUSE_AFTER products in a row the job stops and
 * says so, waits, and goes on where it was; every further refusal doubles the
 * wait. It never tries another way in. The state is saved after every product,
 * so a restart goes on where the last process ended.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.mjs';
import { writeDurable, keepAside } from '../lib/durable.mjs';
import { priceFreshness } from '../lib/freshness.mjs';
import { isProven, needsReview, notChecked, outcomeOf, summarize } from '../matching/proof.mjs';
import { ajioChartOf } from '../matching/brand-charts.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = resolve(process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data'), 'automation.json');
const ON = String(process.env.AUTOMATION ?? 'on').toLowerCase() !== 'off';
const HOUR = 3600_000;
const EVERY_H = Number(process.env.AUTOMATION_EVERY_HOURS || 24);
/** Products one run reads at most, so a large catalogue is spread over days. */
const MAX_PRODUCTS = Number(process.env.AUTOMATION_MAX_PRODUCTS || 1000);
const RECHECK_DAYS = Number(process.env.AUTOMATION_RECHECK_DAYS || 7);
const PAUSE_AFTER = Number(process.env.AUTOMATION_PAUSE_AFTER || 5);
const WAIT_H = [1, 2, 4, 8, 24];
const FIRST_RUN_MS = 10 * 60_000;
export const JOBS = ['prices', 'matches', 'charts'];

const proven = (c) => Object.values(c.competitors ?? {}).filter(isProven);
const ageDays = (c, now) => (now - (Date.parse(c.matchedAt) || 0)) / (24 * HOUR);

/** What each job would read now, the longest waiting first. */
export const DUE = {
  prices: (c) => proven(c).length > 0 && (priceFreshness(c.anchor.price ?? 1, c.anchor.priceAt, c.matchedAt).priceOutdated
    || proven(c).some((m) => priceFreshness(m.product?.price ?? 1, m.product?.priceAt, c.matchedAt).priceOutdated)),
  matches: (c, now) => {
    const all = Object.values(c.competitors ?? {});
    return all.some(notChecked) ? ageDays(c, now) * 24 >= 1 : !all.some(isProven) && !all.some(needsReview) && ageDays(c, now) >= RECHECK_DAYS;
  },
  charts: (c) => { const m = c.competitors?.myntra; return isProven(m) && m.detailAvailable === false && !m.product?.sizeGuide; },
};

/** A new reading in place of a saved one, except where a shop gave no answer this time: what it said before stays, with its own date. */
export function keepAnswers(before, now) {
  if (!before) return now;
  let kept = 0;
  const competitors = Object.fromEntries(Object.entries(now.competitors ?? {}).map(([k, m]) => {
    const old = before.competitors?.[k];
    if (notChecked(m) && old && !notChecked(old)) { kept++; return [k, { ...old, product: old.product && { ...old.product, priceAt: old.product.priceAt ?? before.matchedAt } }]; }
    return [k, m];
  }));
  return kept ? { ...now, competitors, summary: { ...now.summary, ...summarize(now.anchor?.price, competitors) } } : now;
}

const pricesOf = (c) => JSON.stringify([c?.anchor?.price ?? null, ...['myntra', 'ajio'].map((k) => (isProven(c?.competitors?.[k]) ? c.competitors[k].product.price : null))]);
const waiting = (c) => Object.values(c?.competitors ?? {}).filter(needsReview).length;
/** What a run's result says about one product. */
function changeOf(job, before, after) {
  if (job === 'prices') return pricesOf(before) !== pricesOf(after);
  if (job === 'charts') return ajioChartOf(before)?.route !== ajioChartOf(after)?.route || Boolean(after.competitors?.myntra?.product?.sizeGuide?.table?.length);
  return outcomeOf(before?.competitors) !== outcomeOf(after?.competitors);
}

export class Automation {
  /**
   * @param {{ list: () => object[], read: (id: string) => Promise<object|null>, save: (id, cmp) => void, busy?: () => boolean, beforeTick?: () => void }} deps
   */
  constructor(deps, { on = ON, file = FILE, clock = Date.now } = {}) {
    Object.assign(this, { deps, on, file, clock, running: null });
    this.state = { jobs: {}, history: [] };
    try { if (existsSync(file)) this.state = JSON.parse(readFileSync(file, 'utf8')); } catch (err) { console.warn('[automation] could not read', file, err.message, '| kept at', keepAside(file)); }
    for (const [i, k] of JOBS.entries()) this.state.jobs[k] ??= { nextRunAt: new Date(clock() + FIRST_RUN_MS * (i + 1)).toISOString(), lastRun: null, run: null, paused: null };
  }

  save() {
    this.writing = (this.writing ?? Promise.resolve()).then(async () => {
      mkdirSync(dirname(this.file), { recursive: true });
      await writeDurable(this.file, JSON.stringify(this.state));
    }).catch((err) => console.warn('[automation] write failed:', err.message));
    return this.writing;
  }

  view() {
    return {
      jobs: JOBS.map((key) => {
        const j = this.state.jobs[key];
        return { key, state: !this.on ? 'off' : j.paused ? 'paused' : this.running === key ? 'running' : 'idle', lastRun: j.lastRun,
          nextRunAt: !this.on ? null : j.paused?.until ?? (j.run ? null : j.nextRunAt), progress: j.run ? { done: j.run.checked, total: j.run.total } : null,
          paused: j.paused ? { reason: j.paused.reason, shop: j.paused.shop, until: j.paused.until } : null };
      }),
      history: this.state.history,
    };
  }

  start(everyMs = 60_000) {
    if (!this.on) return;
    this.timer = setInterval(() => this.tick().catch((err) => console.error('[automation]', err)), everyMs);
    this.timer.unref();
  }

  stop() { clearInterval(this.timer); this.stopped = true; }

  /** Run the first job that is due. One at a time, and never beside an import. */
  async tick() {
    if (!this.on || this.running || this.stopped) return null;
    this.deps.beforeTick?.();
    if (this.deps.busy?.()) return null;
    const now = this.clock();
    const key = JOBS.find((k) => { const j = this.state.jobs[k]; return j.paused ? Date.parse(j.paused.until) <= now : j.run || Date.parse(j.nextRunAt) <= now; });
    if (!key) return null;
    this.running = key;
    try { await this.runJob(key); } finally { this.running = null; }
    return key;
  }

  async runJob(key) {
    const j = this.state.jobs[key];
    j.paused = null;
    if (!j.run) {
      const now = this.clock(), due = this.deps.list().filter((c) => c?.anchor?.id && DUE[key](c, now))
        .sort((a, b) => String(a.matchedAt ?? '').localeCompare(String(b.matchedAt ?? '')));
      const ids = due.slice(0, MAX_PRODUCTS).map((c) => c.anchor.id);
      j.run = { startedAt: new Date(now).toISOString(), ids, total: ids.length, checked: 0, updated: 0, review: 0, failed: 0, refusals: 0 };
    }
    const r = j.run, silent = { myntra: [], ajio: [] };
    while (r.ids.length) {
      if (this.stopped) { await this.save(); return; }
      if (this.deps.busy?.()) { await this.save(); return; } // an import comes first; the next tick goes on here
      const id = r.ids[0], before = this.deps.list(id);
      let after = null;
      try { after = await this.deps.read(id); } catch (err) { console.error(`[automation] ${key} ${id}:`, err); }
      r.ids.shift();
      r.checked++;
      if (!after) r.failed++;
      else {
        const kept = keepAnswers(before, after);
        this.deps.save(id, kept);
        if (changeOf(key, before, kept)) r.updated++;
        if (waiting(kept) > waiting(before)) r.review++;
        for (const shop of Object.keys(silent)) {
          const m = after.competitors?.[shop];
          silent[shop] = m?.status === 'blocked' || m?.status === 'error' ? [...silent[shop], id] : [];
          if (silent[shop].length < PAUSE_AFTER) continue;
          r.ids.unshift(...silent[shop]); // these had no answer: they are read again after the wait
          r.checked -= silent[shop].length;
          const wait = WAIT_H[Math.min(r.refusals++, WAIT_H.length - 1)] * HOUR;
          j.paused = { reason: m.status === 'blocked' ? 'blocked' : 'shop_unreachable', shop, since: new Date(this.clock()).toISOString(), until: new Date(this.clock() + wait).toISOString() };
          console.warn(`[automation] ${key} paused until ${j.paused.until}: ${shop} did not answer for ${PAUSE_AFTER} products in a row`);
          // A shop that has refused this often is left for the next run.
          if (r.refusals > WAIT_H.length) { j.paused = null; this.finish(key, 'partial'); }
          await this.save();
          return;
        }
      }
      await this.save();
    }
    this.finish(key, r.failed && r.failed === r.checked ? 'failed' : r.failed ? 'partial' : 'done');
    await this.save();
  }

  finish(key, result) {
    const j = this.state.jobs[key], { startedAt, checked, updated, review } = j.run;
    j.lastRun = { startedAt, finishedAt: new Date(this.clock()).toISOString(), result, checked, updated, review };
    j.run = null;
    j.nextRunAt = new Date(Math.max(this.clock() + HOUR, Date.parse(startedAt) + EVERY_H * HOUR)).toISOString();
    this.state.history = [{ key, ...j.lastRun }, ...this.state.history].slice(0, 20);
    console.log(`[automation] ${key} ${result}: ${checked} read, ${updated} updated, ${review} new to review`);
  }
}

let current = null;
/** The app's own instance, made once the store is loaded. */
export async function startAutomation() {
  const [{ store }, { importJobs }, { resolveOrFetchAnchor }, { matchAnchor }, { readFresh }, { asSystem }] = await Promise.all([
    import('../store.mjs'), import('../import/jobs.mjs'), import('../lib/anchor.mjs'), import('../matching/matcher.mjs'), import('../cache/fetch-cache.mjs'), import('../auth/context.mjs')]);
  current = new Automation({
    list: (id) => (id === undefined ? [...store.comparisons.values()] : store.comparisons.get(id) ?? null),
    read: (id) => asSystem(async () => {
      const res = await resolveOrFetchAnchor(id);
      return res.ok ? readFresh(() => matchAnchor(res.anchor, { minScore: config.matchMinScore, strictSku: config.strictSku })) : null;
    }),
    save: (id, cmp) => store.setComparison(id, cmp),
    busy: () => importJobs.active(),
    beforeTick: () => importJobs.retryPaused(),
  });
  current.start();
  return current;
}
export const automationView = () => (current ?? new Automation({ list: () => [] }, { on: false })).view();
