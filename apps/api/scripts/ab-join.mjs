// Join an A/B run set into one per-product dataset: CLIQ listing, each leg's
// verdict per platform, the eye-labelled truth, timings. Used by ab-report.
// Usage: node scripts/ab-join.mjs <out.json> <legA.json> [<legB.json> ...]
import fs from 'fs';
const [OUT, ...LEGS] = process.argv.slice(2);
// Listing identity, not URL spelling: Myntra serves one style as
// 'trousers/allen+solly+sport/…/42293150/buy' (gateway) and 'Trousers/Allen+Solly+Sport/…'
// (HTML fallback), so the style id / Ajio product code is the key.
const norm = (u) => {
  const s = String(u || '').replace(/^https?:\/\//, '').replace(/^\/\//, '').replace(/^www\./, '').toLowerCase();
  const m = s.match(/myntra\.com\/.*\/(\d+)\/buy/) || s.match(/ajio\.com\/.*\/p\/([a-z0-9_]+)/);
  return m ? `${s.includes('myntra') ? 'myntra' : 'ajio'}:${m[1]}` : s;
};
const truthFiles = ['data/truth-batch-80b.json', 'data/truth-batch-heldout.json'];
const batchFiles = ['data/audit-batch-80b-v2.json', 'data/audit-batch-heldout.json'];
const T = truthFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const meta = new Map();
batchFiles.forEach((f, i) => { for (const r of JSON.parse(fs.readFileSync(f, 'utf8'))) meta.set(r.id, { ...r, batch: i === 0 ? '80b' : 'held-out' }); });
const legs = LEGS.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
const truthOf = (id, k, m) => {
  for (const t of T) {
    const p = `${id}|${k}`;
    if (!m) continue;
    if (t.dittos.some((d) => `${d.id}|${d.k}` === p && norm(d.url) === norm(m.url))) return 'ditto';
    if ((t.extra || []).some((e) => `${e.id}|${e.k}` === p && norm(e.image) === norm(m.image))) return 'ditto';
    if ((t.wrong || []).some((w) => w.k === k && (norm(w.url) === norm(m.url) || norm(w.image) === norm(m.image)))) return 'wrong';
    if ((t.unsure || []).some((u) => `${u.id}|${u.k}` === p && norm(u.url) === norm(m.url))) return 'unsure';
  }
  return null;
};
const exists = new Set(T.flatMap((t) => [...t.dittos, ...(t.extra || [])].map((d) => `${d.id}|${d.k}`)));
const products = T.flatMap((t) => t.products);
const rows = products.map((p) => {
  const m = meta.get(p.id) || {};
  const row = { id: p.id, url: p.url, brand: p.brand, title: m.title, price: m.price, mrp: m.mrp, garment: m.garment, batch: m.batch, image: m.image, legs: {} };
  for (const k of ['myntra', 'ajio']) row[`${k}DittoExists`] = exists.has(`${p.id}|${k}`);
  legs.forEach((L) => {
    const r = L.rows.find((x) => x.id === p.id) || {};
    row.legs[L.summary.label] = { seconds: r.seconds, error: r.error };
    for (const k of ['myntra', 'ajio']) {
      const c = r[k] || {};
      row.legs[L.summary.label][k] = { level: c.level, outcome: c.level || c.rejectedBy || c.status, via: c.via, score: c.score, dE: c.dE, url: c.url, image: c.image, title: c.title,
        truth: ['verified', 'review', 'human'].includes(c.level) ? truthOf(p.id, k, c) : null, timing: c.timing };
    }
  });
  return row;
});
fs.writeFileSync(OUT, JSON.stringify({ legs: legs.map((L) => L.summary), rows }, null, 1));
console.log('joined', rows.length, 'products x', legs.length, 'legs');
