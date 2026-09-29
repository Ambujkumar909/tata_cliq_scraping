// Excel report of an A/B run set: every product x platform x leg, with the
// eye-checked truth, plus summary, speed/network, transitions and misses.
// Usage: node scripts/ab-report.mjs <joined.json> <out.xlsx>   (joined = scripts/ab-join.mjs output)
import fs from 'fs';
import ExcelJS from 'exceljs';
import { accuracy, coverage, scores, vias, transitions, FOUND } from './ab-stats.mjs';

const [IN, OUT] = process.argv.slice(2);
const j = JSON.parse(fs.readFileSync(IN, 'utf8'));
const LEGS = j.legs.map((s) => s.label);
const wb = new ExcelJS.Workbook(); wb.creator = 'PriceLens';
const HEAD = (ws) => {
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
};
const link = (u) => (u ? { text: 'open', hyperlink: u } : null);
const pct = (x) => (x == null ? null : Number((x * 100).toFixed(1)));
const FILL = { ditto: 'FFC6EFCE', wrong: 'FFFFC7CE', unsure: 'FFFFEB9C', review: 'FFFFF2CC', none: 'FFF2F2F2' };
const paint = (cell, argb) => { if (argb) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; };
const verdict = (m) => (FOUND.includes(m.level) ? (m.truth === 'ditto' ? 'DITTO (correct)' : m.truth === 'wrong' ? 'DITTO (WRONG)' : m.truth === 'unsure' ? 'DITTO (unsure)' : 'DITTO (unchecked)')
  : m.level === 'review' ? (m.truth === 'ditto' ? 'REVIEW (is ditto)' : m.truth === 'wrong' ? 'REVIEW (look-alike)' : m.truth === 'unsure' ? 'REVIEW (unsure)' : 'REVIEW')
  : m.outcome ? `no ditto (${m.outcome})` : 'no candidate');
const colour = (m) => (FOUND.includes(m.level) ? FILL[m.truth] || FILL.unsure : m.level === 'review' ? (m.truth === 'ditto' ? FILL.ditto : FILL.review) : FILL.none);

// ── Summary ──
const sum = wb.addWorksheet('Summary');
sum.columns = [{ header: 'Measure', key: 'k', width: 52 }, ...LEGS.map((l) => ({ header: l, key: l, width: 16 }))];
const acc = Object.fromEntries(LEGS.map((l) => [l, accuracy(j.rows, l)]));
const cov = Object.fromEntries(LEGS.map((l) => [l, coverage(j.rows, l)]));
const S = Object.fromEntries(j.legs.map((s) => [s.label, s]));
const line = (k, f) => sum.addRow({ k, ...Object.fromEntries(LEGS.map((l) => [l, f(l)])) });
const section = (t) => { const r = sum.addRow({ k: t }); r.font = { bold: true }; paint(r.getCell(1), 'FFE5E7EB'); };
section('ACCURACY (eye-checked truth)');
line('Products', (l) => cov[l].products);
line('Ditto pairs known to exist (product x platform)', (l) => acc[l].exists);
line('Found automatically (DITTO SKU, correct)', (l) => acc[l].auto);
line('Recall, automatic %', (l) => pct(acc[l].recallAuto));
line('Found incl. review queue', (l) => acc[l].withReview);
line('Recall incl. review %', (l) => pct(acc[l].recallWithReview));
line('DITTO SKU verdicts', (l) => acc[l].verified);
line('  of which WRONG (look-alike verified)', (l) => acc[l].verifiedWrong);
line('  of which unsure', (l) => acc[l].verifiedUnsure);
line('Precision of DITTO SKU % (correct / (correct+wrong))', (l) => pct(acc[l].precision));
line('Review queue items', (l) => acc[l].review);
line('  review: real ditto', (l) => acc[l].reviewDitto);
line('  review: look-alike', (l) => acc[l].reviewLookalike);
line('  review: unsure', (l) => acc[l].reviewUnsure);
line('Review precision % (share of queue that is a ditto)', (l) => pct(acc[l].reviewPrecision));
line('Products with a ditto on >=1 platform (exists)', (l) => cov[l].existsAny);
line('Products with a ditto found on >=1 platform', (l) => cov[l].foundAny);
line('Products with a ditto found on both platforms', (l) => cov[l].foundBoth);
for (const k of ['myntra', 'ajio']) {
  const a = Object.fromEntries(LEGS.map((l) => [l, accuracy(j.rows, l, [k])]));
  section(k.toUpperCase());
  line('exists', (l) => a[l].exists); line('found automatically', (l) => a[l].auto); line('recall auto %', (l) => pct(a[l].recallAuto));
  line('recall incl. review %', (l) => pct(a[l].recallWithReview)); line('review items', (l) => a[l].review); line('wrong verified', (l) => a[l].verifiedWrong);
}
for (const b of [...new Set(j.rows.map((r) => r.batch))]) {
  const a = Object.fromEntries(LEGS.map((l) => [l, accuracy(j.rows.filter((r) => r.batch === b), l)]));
  section(`BATCH ${b}`);
  line('exists', (l) => a[l].exists); line('recall auto %', (l) => pct(a[l].recallAuto)); line('recall incl. review %', (l) => pct(a[l].recallWithReview));
}
section('WHY DITTOS WERE MISSED');
const whys = [...new Set(LEGS.flatMap((l) => Object.keys(acc[l].missedAs)))];
for (const w of whys) line(w, (l) => acc[l].missedAs[w] || 0);
section('HOW DITTOS WERE PROVEN');
const V = Object.fromEntries(LEGS.map((l) => [l, vias(j.rows, l)]));
for (const w of [...new Set(LEGS.flatMap((l) => Object.keys(V[l])))]) line(w, (l) => V[l][w] || 0);
section('SPEED (3 products at a time)');
line('Wall time, minutes', (l) => Number((S[l].wallSeconds / 60).toFixed(1)));
line('Throughput, seconds per product', (l) => S[l].throughputSecPerProduct);
line('Per product p50 s', (l) => S[l].perProduct.p50);
line('Per product p90 s', (l) => S[l].perProduct.p90);
for (const p of ['searchMs', 'enrichMs', 'garmentMs', 'photoSweepMs']) line(`Phase ${p} p50 ms (per platform)`, (l) => S[l].phases[p]?.p50 ?? null);
line('Model parses per product', (l) => S[l].parsesPerProduct);
line('ms per parse', (l) => S[l].msPerParse);
section('NETWORK (per product)');
for (const k of [...new Set(LEGS.flatMap((l) => Object.keys(S[l].network)))]) {
  line(`${k} requests`, (l) => S[l].network[k]?.perProduct ?? 0);
  line(`${k} failed (total)`, (l) => S[l].network[k]?.failed ?? 0);
  line(`${k} avg latency ms`, (l) => S[l].network[k]?.avgMs ?? 0);
}
sum.getColumn(1).alignment = { wrapText: true };

// ── Pairs: one row per product x platform ──
const ws = wb.addWorksheet('Pairs');
ws.columns = [
  { header: '#', key: 'n', width: 5 }, { header: 'Batch', key: 'batch', width: 9 }, { header: 'Brand', key: 'brand', width: 18 },
  { header: 'CLIQ product', key: 'title', width: 42 }, { header: 'Garment', key: 'garment', width: 11 }, { header: 'CLIQ MRP', key: 'mrp', width: 10 },
  { header: 'CLIQ', key: 'url', width: 7 }, { header: 'Platform', key: 'k', width: 9 }, { header: 'Ditto exists (truth)', key: 'ex', width: 11 },
  ...LEGS.flatMap((l) => [
    { header: `${l} verdict`, key: `${l}v`, width: 20 }, { header: `${l} shape`, key: `${l}s`, width: 8 }, { header: `${l} dE`, key: `${l}d`, width: 7 },
    { header: `${l} via`, key: `${l}via`, width: 11 }, { header: `${l} listing`, key: `${l}t`, width: 34 }, { header: `${l} link`, key: `${l}u`, width: 7 },
  ]),
  { header: 'Changed', key: 'chg', width: 9 },
];
let n = 0;
for (const r of j.rows) for (const k of ['myntra', 'ajio']) {
  const row = { n: ++n, batch: r.batch, brand: r.brand, title: r.title, garment: r.garment, mrp: r.mrp, url: link(r.url), k, ex: r[`${k}DittoExists`] ? 'yes' : 'not found' };
  for (const l of LEGS) {
    const m = r.legs[l][k]; const shown = FOUND.includes(m.level) || m.level === 'review';
    Object.assign(row, { [`${l}v`]: verdict(m), [`${l}s`]: m.score, [`${l}d`]: m.dE, [`${l}via`]: shown ? m.via || 'garment' : null, [`${l}t`]: shown ? m.title : null, [`${l}u`]: shown ? link(m.url) : null });
  }
  const sig = LEGS.map((l) => `${r.legs[l][k].level}|${r.legs[l][k].url}`);
  row.chg = new Set(sig).size > 1 ? 'yes' : '';
  const x = ws.addRow(row);
  for (const l of LEGS) paint(x.getCell(`${l}v`), colour(r.legs[l][k]));
  for (const c of ['url', ...LEGS.map((l) => `${l}u`)]) if (x.getCell(c).value) x.getCell(c).font = { color: { argb: 'FF0563C1' }, underline: true };
}
HEAD(ws); ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };

// ── Transitions between consecutive legs ──
const tr = wb.addWorksheet('Changes');
tr.columns = [{ header: 'From -> To', key: 'ft', width: 22 }, { header: 'Effect', key: 'tag', width: 13 }, { header: 'Brand', key: 'brand', width: 18 }, { header: 'Platform', key: 'k', width: 9 },
  { header: 'CLIQ product', key: 'title', width: 40 }, { header: 'Before', key: 'x', width: 22 }, { header: 'Before shape/dE', key: 'xs', width: 14 }, { header: 'Before listing', key: 'xt', width: 34 },
  { header: 'After', key: 'y', width: 22 }, { header: 'After shape/dE', key: 'ys', width: 14 }, { header: 'After listing', key: 'yt', width: 34 }];
for (let i = 1; i < LEGS.length; i++) for (const t of transitions(j.rows, LEGS[i - 1], LEGS[i]).sort((a, b) => a.tag.localeCompare(b.tag))) {
  const x = tr.addRow({ ft: `${LEGS[i - 1]} -> ${LEGS[i]}`, tag: t.tag, brand: t.r.brand, k: t.k, title: t.r.title, x: verdict(t.x), xs: t.x.score != null ? `${t.x.score} / ${t.x.dE ?? '-'}` : null, xt: t.x.title,
    y: verdict(t.y), ys: t.y.score != null ? `${t.y.score} / ${t.y.dE ?? '-'}` : null, yt: t.y.title });
  paint(x.getCell('tag'), t.tag === 'GAINED' || t.tag === 'FIXED WRONG' ? FILL.ditto : t.tag === 'LOST' || t.tag === 'NEW WRONG' ? FILL.wrong : null);
}
HEAD(tr);

// ── Score distributions ──
const sd = wb.addWorksheet('Scores');
sd.columns = [{ header: 'Leg', key: 'l', width: 12 }, { header: 'Bucket', key: 'b', width: 26 }, ...['n', 'min', 'p10', 'p50', 'p90', 'max'].map((k) => ({ header: k, key: k, width: 9 }))];
for (const l of LEGS) for (const [b, d] of Object.entries(scores(j.rows, l))) sd.addRow({ l, b, ...d });
HEAD(sd);

await wb.xlsx.writeFile(OUT);
console.log('saved', OUT, '| pairs', n);
