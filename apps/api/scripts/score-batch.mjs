// Score a batch run against its eye-confirmed ground truth.
// Truth = dittos confirmed by eye (data/truth-*.json): `dittos` (by listing URL)
// and `extra` (further correct listings, by image). A pair counts as FOUND when
// the pipeline verified or queued a confirmed listing for it.
// Usage: node scripts/score-batch.mjs <run.json> <truth.json>
import fs from 'fs';
const [RUN, TRUTH] = process.argv.slice(2);
const N = JSON.parse(fs.readFileSync(RUN, 'utf8'));
const { dittos: T, unsure: U = [], extra: E = [], wrong: W = [] } = JSON.parse(fs.readFileSync(TRUTH, 'utf8'));
const norm = (u) => String(u || '').replace(/^https?:\/\//, '').replace(/^\/\//, '');
const okUrl = new Set(T.map((t) => `${t.id}|${t.k}|${norm(t.url)}`));
const okImg = new Set(E.map((e) => `${e.id}|${e.k}|${norm(e.image)}`));
const unsure = new Set(U.map((t) => `${t.id}|${t.k}|${norm(t.url)}`));
const bad = new Set(W.map((w) => `${w.brand}|${w.k}|${norm(w.url || w.image)}`));
// Every pair where a ditto is known to exist — from either list.
const exists = new Set([...T, ...E].map((t) => `${t.id}|${t.k}`));
const found = new Set(); let auto = 0; const wrong = [], unchecked = [], unsures = []; let rq = 0, rqTrue = 0;
for (const r of N) for (const k of ['myntra', 'ajio']) {
  const m = r[k]; if (!m) continue; const p = `${r.id}|${k}`;
  const ok = okUrl.has(`${p}|${norm(m.url)}`) || okImg.has(`${p}|${norm(m.image)}`);
  if (m.level === 'verified') {
    if (ok) { auto++; found.add(p); }
    else if (bad.has(`${r.brand}|${k}|${norm(m.url)}`) || bad.has(`${r.brand}|${k}|${norm(m.image)}`)) wrong.push(`${r.brand}/${k}`);
    else if (unsure.has(`${p}|${norm(m.url)}`)) unsures.push(`${r.brand}/${k}`);
    else unchecked.push(`${r.brand}/${k}`);
  } else if (m.level === 'review') { rq++; if (ok) { rqTrue++; found.add(p); } }
}
const autoFound = [...found].filter((p) => exists.has(p) && N.some((r) => `${r.id}|${'myntra'}` === p ? r.myntra?.level === 'verified' : `${r.id}|ajio` === p && r.ajio?.level === 'verified')).length;
const pct = (a, b) => `${((a / b) * 100).toFixed(1)}%`;
console.log(`Dittos that exist (confirmed by eye): ${exists.size}`);
console.log(`Recall  automatic ${autoFound}/${exists.size} (${pct(autoFound, exists.size)}) | incl. review ${found.size}/${exists.size} (${pct(found.size, exists.size)})`);
console.log(`Precision  verified ${auto + wrong.length + unsures.length + unchecked.length}: correct ${auto}, wrong ${wrong.length}${wrong.length ? ' (' + wrong.join(', ') + ')' : ''}, unprovable ${unsures.length}, not yet eye-checked ${unchecked.length}${unchecked.length ? ' (' + unchecked.join(', ') + ')' : ''}`);
console.log(`Review queue ${rq} items, ${rqTrue} of them true dittos`);
const missed = [...exists].filter((p) => !found.has(p));
console.log(`Missed ${missed.length}: ${missed.map((p) => { const [id, k] = p.split('|'); const r = N.find((x) => x.id === id); return `${r.brand}/${k}(${r[k]?.level || r[k]?.rejectedBy || r[k]?.status})`; }).join(', ')}`);
const s = N.filter((r) => !r.error).map((r) => r.seconds).sort((a, b) => a - b);
console.log(`Speed  p50 ${s[s.length >> 1]} s, p90 ${s[Math.floor(s.length * 0.9)]} s per product (3 concurrent)`);
