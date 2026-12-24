/**
 * The accuracy check.
 *
 *   npm run accuracy                         the two labelled audits in data/, and what the title rules do to them
 *   npm run accuracy -- --run <run.json> <truth.json>   score another run-batch result against a labelled set
 *   npm run accuracy -- --sheet 100 [file]   a sheet of 100 random saved products for a person to check
 *   npm run accuracy -- --check <file>       score the filled sheet, one kind of data at a time
 *   npm run accuracy -- --coverage           how much of the saved results is filled in and current
 *
 * Asks no shop for anything.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { range95 } from '../src/accuracy/check.mjs';

const DATA = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const args = process.argv.slice(2), at = (flag) => args.indexOf(flag);
const pct = (k, n) => { const r = range95(k, n); return n ? `${k} of ${n} (${Math.round((k / n) * 100)}%, likely ${Math.round(r[0] * 100)}–${Math.round(r[1] * 100)}%)` : 'nothing checked'; };
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const TARGET = 0.9;

/** Score one saved run against the pairs confirmed by eye. */
export function scoreRun(run, truth) {
  const norm = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/^\/\//, '');
  const key = (id, k, u) => `${id}|${k}|${norm(u)}`;
  const right = new Set([...truth.dittos.map((t) => key(t.id, t.k, t.url)), ...(truth.extra ?? []).flatMap((e) => [key(e.id, e.k, e.image), ...(e.url ? [key(e.id, e.k, e.url)] : [])])]);
  const unsure = new Set((truth.unsure ?? []).map((t) => key(t.id, t.k, t.url)));
  const exist = new Set([...truth.dittos, ...(truth.extra ?? [])].map((t) => `${t.id}|${t.k}`));
  const s = { exist: exist.size, approved: 0, right: 0, unlabelled: 0, found: new Set(), waiting: new Set() };
  for (const r of run) for (const k of ['myntra', 'ajio']) {
    const m = r[k];
    if (!m || !['verified', 'human', 'review'].includes(m.level)) continue;
    const ok = right.has(key(r.id, k, m.url)) || right.has(key(r.id, k, m.image));
    if (m.level === 'review') { if (ok) s.waiting.add(`${r.id}|${k}`); continue; }
    s.approved++;
    if (ok) { s.right++; s.found.add(`${r.id}|${k}`); } else if (!unsure.has(key(r.id, k, m.url))) s.unlabelled++;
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

async function savedComparisons() {
  const { store } = await import('../src/store.mjs');
  await store.load();
  return [...store.comparisons.values()];
}

async function main() {
  if (at('--sheet') >= 0) {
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
    console.log(`  Wrong approvals: ${m.wrong.length} of ${m.approved}${m.wrong.length ? `, rows ${m.wrong.map((w) => w.row).join(', ')}` : ''}`);
    for (const [k, label] of [['price', 'Prices'], ['mrp', 'MRP'], ['sizes', 'Sizes in stock'], ['fabric', 'Fabric'], ['chart', 'Size charts']]) {
      const x = kinds[k];
      console.log(`${label}: ${x.checked ? `right ${pct(x.right, x.checked)}; missing ${x.missing}; wrong ${x.wrong.length}${x.wrong.length ? `, rows ${x.wrong.map((w) => w.row).join(', ')}` : ''}` : 'nothing checked'}`);
    }
    if (notComparable) console.log(`${notComparable} rows were checked more than a day after the price was read, so their prices and sizes are not scored.`);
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
    console.log('\nThese score results saved in September, so they do not move when the engine changes.\nFor today\'s engine: re-run the same products with scripts/run-batch.mjs --refresh, then use --run.\nThere is no labelled data for prices, sizes, fabric or size charts: use --sheet to make some.');
  }
  process.exit(0);
}
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) await main();
