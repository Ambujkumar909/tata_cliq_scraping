// A/B test harness: run ONE server over a fixed product list and record, per
// product, the verdicts, phase timings, model parses and outbound network
// traffic; then score the run against eye-labelled ground truth.
//
// Run the "before" and "after" servers one after the other (never together —
// they would share the CPU and corrupt each other's timings), then compare:
//
//   node scripts/ab-test.mjs run  <baseUrl> <label> <out.json> <truth.json> [<truth.json> ...]
//   node scripts/ab-test.mjs diff <before.json> <after.json>
//   node scripts/ab-test.mjs rescore <run.json> <truth.json> [...]   (re-score a saved run against current truth)
//
// Every run forces a fresh match (?refresh=true), so nothing is replayed.
import fs from 'fs';

const [MODE, ...ARGS] = process.argv.slice(2);
// Listing identity, not URL spelling (see ab-join.mjs): style id / product code.
const norm = (u) => {
  const s = String(u || '').replace(/^https?:\/\//, '').replace(/^\/\//, '').replace(/^www\./, '').toLowerCase();
  const m = s.match(/myntra\.com\/.*\/(\d+)\/buy/) || s.match(/ajio\.com\/.*\/p\/([a-z0-9_]+)/);
  return m ? `${s.includes('myntra') ? 'myntra' : 'ajio'}:${m[1]}` : s;
};
const quantile = (v, q) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : null; };

function score(rows, truths) {
  const bad = new Set(truths.flatMap((t) => (t.wrong || []).map((w) => `${w.brand}|${w.k}|${norm(w.url || w.image)}`)));
  const okUrl = new Set(), okImg = new Set(), unsure = new Set(), exists = new Set();
  for (const t of truths) {
    for (const d of t.dittos) { okUrl.add(`${d.id}|${d.k}|${norm(d.url)}`); exists.add(`${d.id}|${d.k}`); }
    for (const e of t.extra || []) { okImg.add(`${e.id}|${e.k}|${norm(e.image)}`); exists.add(`${e.id}|${e.k}`); }
    for (const u of t.unsure || []) unsure.add(`${u.id}|${u.k}|${norm(u.url)}`);
  }
  let auto = 0, review = 0, reviewItems = 0; const wrongOrNew = [], unsureV = [], wrongV = [];
  for (const r of rows) for (const k of ['myntra', 'ajio']) {
    const m = r[k]; if (!m) continue; const p = `${r.id}|${k}`;
    const ok = okUrl.has(`${p}|${norm(m.url)}`) || okImg.has(`${p}|${norm(m.image)}`);
    if (m.level === 'verified' || m.level === 'human') {
      if (ok) auto++;
      else if (unsure.has(`${p}|${norm(m.url)}`)) unsureV.push(`${r.brand}/${k}`);
      else if (bad.has(`${r.brand}|${k}|${norm(m.url)}`) || bad.has(`${r.brand}|${k}|${norm(m.image)}`)) (wrongV.push(`${r.brand}/${k}`));
      else wrongOrNew.push({ brand: r.brand, k, id: r.id, a: r.image, c: m.image, title: m.title, url: m.url, score: m.score, dE: m.dE });
    } else if (m.level === 'review') { reviewItems++; if (ok) review++; }
  }
  return { exists: exists.size, auto, withReview: auto + review, reviewItems, wrongVerified: wrongV, unsureVerified: unsureV, unlabelledVerified: wrongOrNew };
}

async function run([BASE, LABEL, OUT, ...TRUTHS]) {
  const truths = TRUTHS.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const ids = [...new Map(truths.flatMap((t) => (t.products || []).map((p) => [p.id, p]))).values()];
  if (!ids.length) throw new Error('truth files carry no "products" list');
  const tel = async () => (await fetch(`${BASE}/telemetry`)).json();
  const t0tel = await tel();
  const res = []; let i = 0; const t0 = Date.now();
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (i < ids.length) {
      const p = ids[i++]; const t = Date.now(); const row = { id: p.id, brand: p.brand };
      try {
        const rs = await fetch(`${BASE}/resolve?url=${encodeURIComponent(p.url)}`, { signal: AbortSignal.timeout(60000) });
        // A product CLIQ would not serve is an infrastructure error, not a miss.
        if (!rs.ok) throw new Error(`resolve ${rs.status}`);
        await fetch(`${BASE}/products/${p.id}/report?refresh=true`, { signal: AbortSignal.timeout(300000) });
        const b = await (await fetch(`${BASE}/products/${p.id}`)).json();
        row.image = b.anchor?.image;
        for (const k of ['myntra', 'ajio']) {
          const m = b.competitors?.[k] || {}; const pr = m.product || {};
          row[k] = { level: m.verification?.level ?? (m.status === 'matched' ? 'unchecked' : null), status: m.status, rejectedBy: m.rejectedBy ?? null,
            via: m.verification?.via ?? null, score: m.verification?.score ?? null, dE: m.verification?.dE ?? null,
            url: pr.url ?? null, image: pr.image ?? null, title: pr.title ?? null, timing: m.timing ?? null };
        }
      } catch (e) { row.error = e.message; }
      row.seconds = (Date.now() - t) / 1000; res.push(row);
      if (res.length % 20 === 0) console.log(`${LABEL} ${res.length}/${ids.length} ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    }
  }));
  const t1tel = await tel();
  const wall = (Date.now() - t0) / 1000;
  const net = {};
  for (const [k, v] of Object.entries(t1tel.network || {})) {
    const b = t0tel.network?.[k] || { requests: 0, failed: 0, avgMs: 0 };
    const reqs = v.requests - b.requests;
    net[k] = { requests: reqs, perProduct: +(reqs / ids.length).toFixed(1), failed: v.failed - b.failed,
      mbPerProduct: v.mb != null ? +(((v.mb - (b.mb || 0)) / ids.length).toFixed(3)) : null, unsized: (v.unsized ?? 0) - (b.unsized ?? 0),
      avgMs: reqs ? Math.round((v.avgMs * v.requests - b.avgMs * b.requests) / reqs) : 0 };
  }
  const parses = (t1tel.garment?.parsed ?? 0) - (t0tel.garment?.parsed ?? 0);
  const parseMs = (t1tel.garment?.parseMs ?? 0) - (t0tel.garment?.parseMs ?? 0);
  const phases = {};
  for (const key of ['searchMs', 'enrichMs', 'garmentMs', 'photoSweepMs']) {
    const v = res.flatMap((r) => ['myntra', 'ajio'].map((k) => r[k]?.timing?.[key]).filter((x) => x != null));
    phases[key] = { p50: quantile(v, 0.5), p90: quantile(v, 0.9) };
  }
  const sec = res.filter((r) => !r.error).map((r) => r.seconds);
  const summary = {
    label: LABEL, products: ids.length, errors: res.filter((r) => r.error).length,
    wallSeconds: +wall.toFixed(1), throughputSecPerProduct: +(wall / ids.length).toFixed(2),
    perProduct: { p50: quantile(sec, 0.5), p90: quantile(sec, 0.9), max: quantile(sec, 1) },
    phases, parses, parsesPerProduct: +(parses / ids.length).toFixed(1), msPerParse: parses ? Math.round(parseMs / parses) : null,
    network: net, accuracy: score(res, truths),
  };
  fs.writeFileSync(OUT, JSON.stringify({ summary, rows: res }, null, 1));
  console.log(JSON.stringify({ ...summary, accuracy: { ...summary.accuracy, unlabelledVerified: summary.accuracy.unlabelledVerified.length } }, null, 1));
}

function diff([A, B]) {
  const a = JSON.parse(fs.readFileSync(A, 'utf8')).summary, b = JSON.parse(fs.readFileSync(B, 'utf8')).summary;
  const pct = (x, n) => (n ? `${((x / n) * 100).toFixed(1)}%` : '-');
  const line = (name, x, y, lowerIsBetter = true) => {
    const d = x != null && y != null && x !== 0 ? ((y - x) / x) * 100 : null;
    const tag = d == null ? '' : Math.abs(d) < 1 ? '  (same)' : (lowerIsBetter ? d < 0 : d > 0) ? `  (better ${Math.abs(d).toFixed(0)}%)` : `  (worse ${Math.abs(d).toFixed(0)}%)`;
    console.log(`  ${name.padEnd(34)} ${String(x).padStart(10)}  ->  ${String(y).padEnd(10)}${tag}`);
  };
  console.log(`\n${a.label}  ->  ${b.label}   (${a.products} products)`);
  console.log(' ACCURACY');
  line('dittos known to exist', a.accuracy.exists, b.accuracy.exists);
  line('found automatically', a.accuracy.auto, b.accuracy.auto, false);
  line('found incl. review', a.accuracy.withReview, b.accuracy.withReview, false);
  console.log(`  ${'recall auto / incl. review'.padEnd(34)} ${`${pct(a.accuracy.auto, a.accuracy.exists)} / ${pct(a.accuracy.withReview, a.accuracy.exists)}`.padStart(10)}  ->  ${pct(b.accuracy.auto, b.accuracy.exists)} / ${pct(b.accuracy.withReview, b.accuracy.exists)}`);
  line('verified, not in truth (eye-check)', a.accuracy.unlabelledVerified.length, b.accuracy.unlabelledVerified.length);
  line('review queue items', a.accuracy.reviewItems, b.accuracy.reviewItems);
  console.log(' SPEED');
  line('throughput s/product (3 at a time)', a.throughputSecPerProduct, b.throughputSecPerProduct);
  line('per product p50 s', a.perProduct.p50, b.perProduct.p50);
  line('per product p90 s', a.perProduct.p90, b.perProduct.p90);
  for (const k of Object.keys(b.phases)) line(`phase ${k} p50 ms`, a.phases[k]?.p50 ?? null, b.phases[k]?.p50 ?? null);
  console.log(' WORK');
  line('model parses per product', a.parsesPerProduct, b.parsesPerProduct);
  line('ms per parse', a.msPerParse, b.msPerParse);
  console.log(' NETWORK (per product)');
  for (const k of Object.keys({ ...a.network, ...b.network })) {
    line(`${k} requests`, a.network[k]?.perProduct ?? 0, b.network[k]?.perProduct ?? 0);
    line(`${k} avg latency ms`, a.network[k]?.avgMs ?? 0, b.network[k]?.avgMs ?? 0);
  }
}

function rescore([RUN, ...TRUTHS]) {
  const j = JSON.parse(fs.readFileSync(RUN, 'utf8'));
  const a = score(j.rows, TRUTHS.map((t) => JSON.parse(fs.readFileSync(t, 'utf8'))));
  const pct = (x) => `${((x / a.exists) * 100).toFixed(1)}%`;
  console.log(`${j.summary.label.padEnd(10)} dittos ${a.exists} | auto ${a.auto} (${pct(a.auto)}) | incl review ${a.withReview} (${pct(a.withReview)}) | WRONG verified ${a.wrongVerified.length}${a.wrongVerified.length ? ' [' + a.wrongVerified.join(', ') + ']' : ''} | unsure ${a.unsureVerified.length} | not yet eye-checked ${a.unlabelledVerified.length} | review queue ${a.reviewItems}`);
}

if (MODE === 'run') await run(ARGS);
else if (MODE === 'rescore') rescore(ARGS);
else if (MODE === 'diff') diff(ARGS);
else console.log('usage: ab-test.mjs run <base> <label> <out.json> <truth.json...> | diff <a.json> <b.json>');
