/**
 * A 10,000-product import from upload to Excel, with one crash in the middle.
 *
 *   node scripts/stress-import.mjs [rows]
 *
 * The shops are stand-ins inside this process: no request leaves the machine.
 * Their made-up answers cover every kind of result, so the run can check that
 * each product ends with exactly one, the right one. It measures the software
 * around the matching (the queue, the saved state, the summary, the Excel).
 * How long a real run takes is up to the shops.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROWS = Math.max(200, Number(process.argv[2]) || 10_000);
const PHASE = process.argv[3];
const HEAD = 'https://www.tatacliq.com/p-';
const idOf = (i) => `MP${String(900_000_000_000 + i).padStart(15, '0')}`;
/** What the made-up shops do with product i, and the one result it must end with. */
const KINDS = ['matched', 'matched', 'matched', 'matched', 'review', 'no_match', 'no_match', 'error', 'not_checked', 'matched'];
const kindOf = (i) => KINDS[i % KINDS.length];

if (!PHASE) {
  const dir = mkdtempSync(join(tmpdir(), 'pricelens-stress-'));
  const env = { ...process.env, CACHE_DIR: dir, CATALOG_DIR: dir, REDIS_URL: '', PACE_RATE: '100000', PACE_BURST: '100000', PACE_MIN_GAP: '0', PACE_JITTER: '1',
    GARMENT_VERIFY: 'false', SWEEP_RETRY_BUDGET_MIN: '0.02', IMPORT_CONCURRENCY: '100', FETCH_RETRIES: '0', LOG_LEVEL: 'error' };
  // A reviewer's SAME stands for the photo proof, which needs real photos.
  writeFileSync(join(dir, 'verdicts.json'), JSON.stringify(Array.from({ length: ROWS }, (_, i) => i).filter((i) => kindOf(i) === 'matched')
    .map((i) => ({ cliqId: idOf(i), platform: 'ajio', candidateId: `${460_000_000 + i}001`, listing: `${460_000_000 + i}_blue`, verdict: 'same', at: new Date().toISOString() }))));
  const run = (phase) => new Promise((done) => {
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), String(ROWS), phase], { env, stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('exit', (code, signal) => done({ code, signal }));
  });
  console.log(`${ROWS.toLocaleString('en-IN')} products`);
  const crash = await run('crash');
  const finish = await run('finish');
  const reopen = await run('reopen');
  rmSync(dir, { recursive: true, force: true });
  const ok = crash.signal === 'SIGKILL' && finish.code === 0 && reopen.code === 0;
  console.log(ok ? '\nPassed' : '\nFailed');
  process.exit(ok ? 0 : 1);
}

// ── The stand-in shops ────────────────────────────────────────
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const NOTHING = '<script>window.__myx = {"searchData":{"results":{"totalCount":0,"products":[]}}}</script>';
globalThis.fetch = async (input) => {
  const u = String(input?.url ?? input), host = new URL(u).hostname;
  if (host.endsWith('tatacliq.com')) {
    if (u.includes('/sizeGuide')) return json({ status: 'fail' });
    const id = /mp(\d{12,})/i.exec(u)?.[1];
    if (!id) return json({}, 404);
    const i = Number(id) - 900_000_000_000;
    if (kindOf(i) === 'error') return json({ status: 'FAILURE' }, 404);
    return json({ productName: `Style${i} Blue Shirt`, brandName: 'Acme', productColor: 'Blue', mrpPrice: { doubleValue: 2000 }, winningSellerPrice: { doubleValue: 1000 + (i % 500) }, categoryHierarchy: [{ category_name: "Men's Clothing" }], galleryImagesList: [], seo: {} });
  }
  const i = Number(/style(\d+)/i.exec(decodeURIComponent(u))?.[1] ?? NaN);
  if (host.endsWith('ajio.com')) {
    if (kindOf(i) === 'not_checked') throw new Error('stand-in: no answer');
    const has = Number.isFinite(i) && ['matched', 'review'].includes(kindOf(i));
    return json({ pagination: { totalCount: has ? 1 : 0, totalPages: 1 }, products: has ? [{ code: `${460_000_000 + i}001`, brandName: 'Acme', name: `Style${i} Shirt`, segmentNameText: 'Men', brickNameText: 'Shirts',
      wasPriceData: { value: 2000 }, price: { value: 900 }, url: `/acme/p/${460_000_000 + i}_blue`, fnlColorVariantData: { colorGroup: `${460_000_000 + i}_blue` } }] : [] });
  }
  if (host.endsWith('myntra.com')) return u.includes('/gateway/') ? json({ totalCount: 0, products: [], hasNextPage: false }) : new Response(NOTHING);
  return new Response('', { status: 404 });
};

// ── The run itself ────────────────────────────────────────────
const { store } = await import('../src/store.mjs');
const { importJobs } = await import('../src/import/jobs.mjs');
const { parseSheet } = await import('../src/import/parse.mjs');
const { toExportRow, unavailableRow } = await import('../src/export/rows.mjs');
const { buildWorkbook } = await import('../src/export/workbook.mjs');
const { fieldsOf } = await import('../src/export/fields.mjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const seconds = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`;
let peak = 0;
const mem = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 100);
let failed = 0;
const check = (label, ok, more = '') => { if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${more ? `: ${more}` : ''}`); };

let t = Date.now();
await store.load();
await importJobs.init();

if (PHASE === 'crash') {
  const parsed = await parseSheet(Buffer.from(['Product link', ...Array.from({ length: ROWS }, (_, i) => `${HEAD}${idOf(i).toLowerCase()}`)].join('\n')), 'stress.csv');
  check('every row read', parsed.total === ROWS, `${parsed.total}`);
  const job = importJobs.create({ filename: 'stress.csv', parsed });
  t = Date.now();
  importJobs.start(job.id);
  while (job.done < ROWS * 0.4) await wait(20);
  console.log(`  ${job.done} done in ${seconds(t)}, memory ${Math.round(peak / 1048576)} MB. Stopping the process now, without warning.`);
  process.kill(process.pid, 'SIGKILL');
}

const [job] = importJobs.jobs.values();
if (PHASE === 'reopen') {
  check('after another restart every result is still there', job.items.every((i) => i.status === 'error' || store.getComparison(i.id)), `${store.comparisons.size} comparisons`);
  process.exit(failed ? 1 : 0);
}
const kept = job.items.filter((i) => i.state !== 'pending').length;
console.log(`  started again in ${seconds(t)}`);
check('the run went on by itself', job.status === 'running', `${kept} results were already saved`);
t = Date.now();
while (importJobs.running.size) await wait(50);
console.log(`  finished the rest in ${seconds(t)}`);

const totals = {};
for (const i of job.items) totals[i.status] = (totals[i.status] ?? 0) + 1;
const expected = {};
for (let i = 0; i < ROWS; i++) expected[kindOf(i)] = (expected[kindOf(i)] ?? 0) + 1;
check('the run is finished', job.status === 'done', job.status);
check('no product is lost or repeated', job.items.length === ROWS && new Set(job.items.map((i) => i.id)).size === ROWS);
check('each product has its one right result', job.items.every((x, i) => x.status === kindOf(i)), JSON.stringify(totals));
check('the summary adds up', job.done === ROWS && job.matched + job.review + job.noMatch + job.notChecked + job.failed === ROWS
  && job.matched === expected.matched && job.notChecked === expected.not_checked, `${job.matched} matched, ${job.review} to review, ${job.noMatch} with no match, ${job.notChecked} not checked, ${job.failed} not on Tata CLiQ`);
check('every compared product kept its comparison', job.items.every((i) => i.status === 'error' || store.getComparison(i.id)));
t = Date.now();
const rows = job.items.map((i, n) => { const c = store.getComparison(i.id), flat = c && toExportRow(c); return { ...(c ? { ...flat, fields: fieldsOf(c, flat) } : unavailableRow(i)), id: i.id, sourceRow: n + 2 }; });
const book = await buildWorkbook([], { sheets: [{ name: 'stress', rows }], complete: job.completeness });
check('the Excel has every product', rows.length === ROWS, `${(book.length / 1048576).toFixed(1)} MB in ${seconds(t)}`);
clearInterval(mem);
const { persistence } = await import('../src/cache/persistence.mjs');
await persistence.close();
console.log(`  highest memory ${Math.round(peak / 1048576)} MB`);
process.exit(failed ? 1 : 0);
