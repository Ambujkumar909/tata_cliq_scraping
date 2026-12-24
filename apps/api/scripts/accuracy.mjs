/**
 * The accuracy check.
 *
 *   npm run accuracy                         the two labelled audits in data/, and what the title rules do to them
 *   npm run accuracy -- --rerun [count]      match the held-out products and the audited shoes again with today's engine, then score them
 *   npm run accuracy -- --run <run.json> <truth.json>   score another run-batch result against a labelled set
 *   npm run accuracy -- --sheet 100 [file]   a sheet of 100 random saved products for a person to check
 *   npm run accuracy -- --check <file>       score the filled sheet, one kind of data at a time
 *   npm run accuracy -- --charts             size charts for Ajio products: how many get one by each route, and how right the brand route is
 *   npm run accuracy -- --coverage           how much of the saved results is filled in and current
 *
 * Only --rerun asks the shops anything. It goes at the app's own pace, one
 * product at a time, keeps what it has when stopped, and stops by itself when a
 * shop does not answer. It starts with an empty memory, so nothing found
 * earlier helps it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { range95 } from '../src/accuracy/check.mjs';
import { regionForGarment } from '../src/lib/imagecolor.mjs';
import { detectGarment } from '../src/lib/normalize.mjs';

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const args = process.argv.slice(2), at = (flag) => args.indexOf(flag);
const pct = (k, n) => { const r = range95(k, n); return n ? `${k} of ${n} (${Math.round((k / n) * 100)}%, likely ${Math.round(r[0] * 100)}–${Math.round(r[1] * 100)}%)` : 'nothing checked'; };
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const TARGET = 0.9;
const isObject = (r) => ['footwear', 'bag'].includes(regionForGarment(r.garment || detectGarment(r.title)));

/** Score one saved run against the pairs confirmed by eye. */
export function scoreRun(run, truth) {
  const norm = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/^\/\//, '');
  const key = (id, k, u) => `${id}|${k}|${norm(u)}`;
  const right = new Set([...truth.dittos.map((t) => key(t.id, t.k, t.url)), ...(truth.extra ?? []).flatMap((e) => [key(e.id, e.k, e.image), ...(e.url ? [key(e.id, e.k, e.url)] : [])])]);
  const different = new Set((truth.different ?? []).map((t) => key(t.id, t.k, t.url)));
  const unsure = new Set((truth.unsure ?? []).map((t) => key(t.id, t.k, t.url)));
  const exist = new Set([...truth.dittos, ...(truth.extra ?? [])].map((t) => `${t.id}|${t.k}`));
  const s = { exist: exist.size, approved: 0, right: 0, wrong: 0, unlabelled: 0, found: new Set(), waiting: new Set() };
  for (const r of run) for (const k of ['myntra', 'ajio']) {
    const m = r[k];
    if (!m || !['verified', 'human', 'review'].includes(m.level)) continue;
    const ok = right.has(key(r.id, k, m.url)) || right.has(key(r.id, k, m.image));
    if (m.level === 'review') { if (ok) s.waiting.add(`${r.id}|${k}`); continue; }
    s.approved++;
    if (ok) { s.right++; s.found.add(`${r.id}|${k}`); } else if (different.has(key(r.id, k, m.url))) s.wrong++; else if (!unsure.has(key(r.id, k, m.url))) s.unlabelled++;
  }
  s.missed = [...exist].filter((p) => !s.found.has(p));
  return s;
}

function printRun(name, run, truth) {
  const s = scoreRun(run, truth);
  console.log(`\n${name}`);
  console.log(`  Found and approved: ${pct(s.found.size, s.exist)} of the products known to be on the other site`);
  console.log(`  Waiting for review: ${s.waiting.size}`);
  console.log(`  Approved: ${s.approved}, right: ${s.right}, not confirmed by the labels: ${s.unlabelled}`);
  const short = Math.ceil(TARGET * s.exist) - s.found.size;
  console.log(`  Target of ${TARGET * 100}%: ${short > 0 ? `${short} more needed` : 'reached'}`);
  printObjects(run, truth);
}

/** Shoes and bags on their own line: they have their own rules, and share a price and a shape far more often than clothes. */
function printObjects(run, truth) {
  const rows = run.filter(isObject), ids = new Set(rows.map((r) => r.id)), only = (xs) => (xs ?? []).filter((t) => ids.has(t.id));
  if (!rows.length) return;
  const s = scoreRun(rows, { ...truth, dittos: only(truth.dittos), extra: only(truth.extra) });
  const kinds = Object.entries(rows.reduce((n, r) => { const k = regionForGarment(r.garment || detectGarment(r.title)) === 'bag' ? 'bags' : 'shoes'; n[k]++; return n; }, { shoes: 0, bags: 0 })).map(([k, n]) => `${n} ${k}`).join(', ');
  console.log(`  Shoes and bags (${kinds}): ${s.found.size} of the ${s.exist} known pairs found and approved, ${s.waiting.size} waiting for review; ${s.approved} approved in all, ${s.wrong} known to be wrong, ${s.unlabelled} to be looked at`);
}

async function textRules(name, run, truth) {
  const { hardGates } = await import('../src/matching/evidence.mjs');
  const byId = new Map(run.map((r) => [r.id, r]));
  // The labels keep the address, not the title; the address spells the title out.
  const titleOf = (u) => { const m = String(u).split(/[?#]/)[0].match(/\/([^/]+)\/(?:\d+\/buy|p\/)/); return m ? m[1].replace(/[-+]/g, ' ') : null; };
  const refused = (list) => {
    let n = 0; const why = {};
    for (const t of list ?? []) {
      const a = byId.get(t.id), title = a && t.url && titleOf(t.url);
      if (!title) continue;
      n++;
      const g = hardGates({ brand: a.brand, title: a.title, color: a.color, garment: a.garment }, { brand: t.brand || a.brand, title });
      for (const [k, v] of Object.entries(g.reasons)) if (v.ok === false) why[k] = (why[k] ?? 0) + 1;
    }
    return { n, why };
  };
  const d = refused(truth.dittos);
  console.log(`\n${name}: real pairs the title rules refuse, left to the photo check: ${Object.values(d.why).reduce((a, b) => a + b, 0)} of ${d.n} ${JSON.stringify(d.why)}`);
}

/** What the size chart routes read of a product, so one run measures them too. */
const chartFacts = (p) => p && { id: p.id, brand: p.brand, title: p.title, gender: p.gender, garment: p.garment, articleType: p.articleType, url: p.url, attributes: { fit: p.attributes?.fit ?? null }, sizeGuide: p.sizeGuide ?? null, priceAt: p.priceAt ?? null };

async function rerun(count) {
  const dir = resolve(DATA, '..', 'accuracy-run'), out = resolve(dir, 'heldout.json');
  mkdirSync(dir, { recursive: true });
  process.env.CACHE_DIR = dir;
  process.env.REDIS_URL = '';
  // Plain requests only, whatever the shell has set.
  process.env.AJIO_BROWSER_COOKIES = 'false';
  delete process.env.SCRAPE_PROXY;
  const models = process.env.MODEL_DIR || resolve(DATA, '..', '.cache', 'models');
  if (!existsSync(models)) { console.log('The photo models are missing. Run "npm run models" first.'); return; }
  const { resolveOrFetchAnchor } = await import('../src/lib/anchor.mjs');
  const { matchAnchor } = await import('../src/matching/matcher.mjs');
  const truth = json(resolve(DATA, 'truth-batch-heldout.json'));
  const known = new Set([...truth.dittos, ...(truth.extra ?? [])].map((t) => t.id));
  // Products known to be on another shop: the ones a recall figure needs.
  const shoes = json(resolve(DATA, 'truth-shoes.json'));
  const heldOut = json(resolve(DATA, 'audit-batch-heldout.json')).filter((r) => known.has(r.id));
  const list = [...heldOut, ...shoes.products].slice(0, count);
  const done = existsSync(out) ? json(out).filter((r) => !r.error && r.myntra?.status !== 'error' && r.ajio?.status !== 'error') : [];
  const silent = { myntra: 0, ajio: 0 };
  for (const [n, p] of list.entries()) {
    if (done.some((r) => r.id === p.id)) continue;
    const t = Date.now(), row = { id: p.id, brand: p.brand, title: p.title, mrp: p.mrp, color: p.color, garment: p.garment };
    const res = await resolveOrFetchAnchor(p.id);
    if (!res.ok) row.error = res.reason;
    else {
      const cmp = await matchAnchor(res.anchor);
      row.charts = { matchedAt: cmp.matchedAt, anchor: chartFacts(cmp.anchor), competitors: Object.fromEntries(Object.entries(cmp.competitors).map(([k, m]) => [k, { status: m.status, verification: m.verification, attributes: { fit: m.attributes?.fit ?? null }, product: chartFacts(m.product) }])) };
      for (const k of ['myntra', 'ajio']) {
        const m = cmp.competitors[k], x = m.product || m.nearest || {};
        row[k] = { level: m.verification?.level ?? null, status: m.status, rejectedBy: m.rejectedBy ?? null, score: m.verification?.score ?? null, dE: m.verification?.dE ?? null, via: m.verification?.via ?? null, foundThrough: m.foundThrough ?? null, title: x.title ?? null, mrp: x.mrp ?? null, url: x.url ?? null, image: x.image ?? null };
        silent[k] = ['error', 'blocked'].includes(m.status) ? silent[k] + 1 : 0;
      }
    }
    row.seconds = Math.round((Date.now() - t) / 1000);
    done.push(row);
    writeFileSync(out, JSON.stringify(done, null, 1));
    const say = (k) => (row[k]?.level === 'verified' ? 'found' : row[k]?.level === 'review' ? 'to review' : ['error', 'blocked'].includes(row[k]?.status) ? 'no answer' : 'not found');
    console.log(`${n + 1} of ${list.length}  ${p.brand}: ${row.error ? 'no longer on Tata CLiQ' : `Myntra ${say('myntra')}, Ajio ${say('ajio')}`} (${row.seconds} s)`);
    const refused = Object.keys(silent).find((k) => silent[k] >= 5);
    if (refused) { console.log(`\n${refused === 'ajio' ? 'Ajio' : 'Myntra'} did not answer for 5 products in a row, so the run stopped. Run it again later: it goes on from here.`); break; }
  }
  // Only products still on sale at Tata CLiQ, and only shops that answered, can be scored.
  const asked = new Set(done.filter((r) => !r.error).flatMap((r) => ['myntra', 'ajio'].filter((k) => !['error', 'blocked'].includes(r[k].status)).map((k) => `${r.id}|${k}`)));
  const only = (xs) => (xs ?? []).filter((t) => asked.has(`${t.id}|${t.k}`));
  const through = done.flatMap((r) => ['myntra', 'ajio'].filter((k) => r[k]?.level === 'verified' && r[k].foundThrough).map((k) => `${r.brand} on ${k === 'ajio' ? 'Ajio' : 'Myntra'}: ${r[k].url}`));
  const inSet = new Set(heldOut.map((r) => r.id)), held = done.filter((r) => inSet.has(r.id)), extra = done.filter((r) => !inSet.has(r.id));
  printRun(`${held.length} held-out products, matched again today`, held, { ...truth, dittos: only(truth.dittos), extra: only(truth.extra) });
  if (extra.length) {
    console.log(`\nEvery shoe and bag, with ${extra.length} more shoe products from the September audits`);
    printObjects(done, { dittos: only([...truth.dittos, ...shoes.dittos]), extra: only(truth.extra), different: only(shoes.different) });
    for (const r of extra.filter((x) => !x.error)) for (const k of ['myntra', 'ajio']) if (r[k].level === 'verified') console.log(`    ${r.title}: ${r[k].url}`);
  }
  console.log(`\nApproved only because the other shop's match was used to search: ${through.length}`);
  for (const line of through) console.log(`    ${line}`);
  console.log(`  Left out: ${done.filter((r) => r.error).length} products no longer on Tata CLiQ. A listing the shop has since removed still counts as missed.`);
  console.log(`  "Not confirmed by the labels" means a person should look: open the links in ${out}.`);
  printCharts(done.map((r) => r.charts).filter(Boolean), await import('../src/matching/brand-charts.mjs'));
}

/** Size charts for Ajio listings, from the comparisons given (already learned by the store, or here). */
function printCharts(comparisons, { chartRoutes, learnChart, measureBrandCharts }) {
  for (const c of comparisons) learnChart(c);
  const r = chartRoutes(comparisons), m = measureBrandCharts(), share = (n) => `${n} (${r.products ? Math.round((n / r.products) * 100) : 0}%)`;
  console.log(`\nSize charts for the ${r.products} Ajio products proven in ${comparisons.length} saved comparisons`);
  console.log(`  Ajio's own chart: ${share(r.own)}`);
  console.log(`  Same product on Myntra: ${share(r.same_product)}`);
  console.log(`  Brand chart, from three or more Myntra listings: ${share(r.brand)}`);
  console.log(`  Missing, in the review list: ${share(r.missing)}`);
  console.log(`\nThe brand route, tested by hiding each of the ${m.charts} Myntra charts held (${m.groups} groups of brand, gender, category and fit)`);
  console.log(`  Could be worked out from the others: ${m.predicted} (${m.notPredicted.too_few} have too few others, ${m.notPredicted.differ} belong to groups that disagree)`);
  console.log(`  Every measurement within 1 cm: ${pct(m.allRight, m.predicted)}`);
  console.log(`  Single measurements within 1 cm: ${pct(m.cellsRight, m.cells)}`);
  for (const w of m.wrong.slice(0, 20)) console.log(`    ${w.off} of ${w.of} off: ${w.listing}`);
}

async function savedComparisons() {
  const { store } = await import('../src/store.mjs');
  await store.load();
  return [...store.comparisons.values()];
}

async function main() {
  if (at('--rerun') >= 0) await rerun(Number(args[at('--rerun') + 1]) || Infinity);
  else if (at('--sheet') >= 0) {
    const { buildCheckSheet } = await import('../src/accuracy/check.mjs');
    const count = Math.max(1, Number(args[at('--sheet') + 1]) || 100), out = resolve(args[at('--sheet') + 2] ?? 'accuracy-check.xlsx');
    const all = await savedComparisons();
    writeFileSync(out, await buildCheckSheet(all, count));
    console.log(`${Math.min(count, all.length)} products written to ${out}.`);
  } else if (at('--check') >= 0) {
    const { scoreCheckSheet } = await import('../src/accuracy/check.mjs');
    const file = args[at('--check') + 1];
    const { matches: m, kinds, notComparable } = await scoreCheckSheet(readFileSync(file), basename(file));
    console.log(`Matches, on ${m.checked} checked rows`);
    console.log(`  Found and approved: ${pct(m.found, m.exist)}`);
    console.log(`  Missed: ${m.missed.length} (${m.waiting} waiting for review, ${m.notChecked} not checked)`);
    const o = m.objects;
    console.log(`  Shoes and bags, on ${o.checked} rows: found and approved ${pct(o.found, o.exist)}, ${o.wrong} of ${o.approved} approvals wrong`);
    console.log(`  Wrong approvals: ${m.wrong.length} of ${m.approved}${m.wrong.length ? `, rows ${m.wrong.map((w) => w.row).join(', ')}` : ''}`);
    for (const [k, label] of [['price', 'Prices'], ['mrp', 'MRP'], ['sizes', 'Sizes in stock'], ['fabric', 'Fabric'], ['chart', 'Size charts']]) {
      const x = kinds[k];
      console.log(`${label}: ${x.checked ? `right ${pct(x.right, x.checked)}; missing ${x.missing}; wrong ${x.wrong.length}${x.wrong.length ? `, rows ${x.wrong.map((w) => w.row).join(', ')}` : ''}` : 'nothing checked'}`);
    }
    if (notComparable) console.log(`${notComparable} rows were checked more than a day after the price was read, so their prices and sizes are not scored.`);
  } else if (at('--charts') >= 0) {
    printCharts(await savedComparisons(), await import('../src/matching/brand-charts.mjs'));
  } else if (at('--coverage') >= 0) {
    const { coverage } = await import('../src/accuracy/check.mjs');
    console.table(coverage(await savedComparisons()));
  } else if (at('--run') >= 0) {
    const [run, truth] = args.slice(at('--run') + 1);
    printRun(basename(run), json(run), json(truth));
  } else {
    const sets = [['80 products the limits were tuned on (September 2026)', 'audit-batch-80b-v2.json', 'truth-batch-80b.json'], ['80 products kept out of tuning (September 2026)', 'audit-batch-heldout.json', 'truth-batch-heldout.json']];
    for (const [name, r, t] of sets) printRun(name, json(resolve(DATA, r)), json(resolve(DATA, t)));
    for (const [name, r, t] of sets) await textRules(name, json(resolve(DATA, r)), json(resolve(DATA, t)));
    console.log('\nThese score results saved in September, so they do not move when the engine changes.\nFor today\'s engine: use --rerun.\nThere is no labelled data for prices, sizes, fabric or size charts: use --sheet to make some.');
  }
  process.exit(0);
}
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main();
