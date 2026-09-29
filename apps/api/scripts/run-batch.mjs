// Sample N random live CLIQ products (excluding any id in the given audit
// files), run each through the API end to end, and save results as Excel.
//
// Usage: node scripts/run-batch.mjs <N> <out.xlsx> [exclude1.json exclude2.json ...]
//        node scripts/run-batch.mjs --refresh <out.xlsx> <id> [<id> ...]
//          re-runs just those products (forced re-scrape) and rebuilds the Excel
//          from the saved results next to it (<out>.json)
import fs from 'fs';
import ExcelJS from 'exceljs';
import { searchTataCliq } from '../src/sources/tatacliq.mjs';

const REFRESH = process.argv[2] === '--refresh';
const [N = '80', OUT = 'batch.xlsx', ...EXCL] = process.argv.slice(2);
const saved = REFRESH ? JSON.parse(fs.readFileSync(OUT.replace(/\.xlsx$/, '.json'), 'utf8')) : null;
const exclude = REFRESH ? new Set() : new Set(EXCL.flatMap((f) => JSON.parse(fs.readFileSync(f, 'utf8')).map((r) => r.id)));
const TERMS = ['men shirt', 'men tshirt', 'men jeans', 'women kurta', 'women dress', 'women top', 'women jeans', 'men trousers',
  'women kurta set', 'men polo', 'women shirt', 'men jacket', 'women trousers', 'men sneakers', 'women tshirt', 'men casual shirt',
  'women palazzo', 'men chinos', 'women co-ord set', 'men sweatshirt', 'women skirt', 'men shorts', 'women blazer', 'men kurta'];
let seed = Date.now() % 2147483647; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pool = new Map();
for (const t of REFRESH ? [] : TERMS) {
  const r = await searchTataCliq(t, { page: Math.floor(rnd() * 8), pageSize: 40 });
  for (const c of r.candidates || []) if (c.url && c.brand && !exclude.has(c.id)) pool.set(c.id, c);
}
const all = [...pool.values()].sort(() => rnd() - 0.5);
const seen = new Set(), pick = REFRESH ? saved.filter((r) => EXCL.includes(r.id)) : [];
for (const c of all) if (!seen.has(c.brand) && pick.length < Number(N)) { seen.add(c.brand); pick.push(c); }
for (const c of all) { if (pick.length >= Number(N)) break; if (!pick.includes(c)) pick.push(c); }
console.log(`pool ${pool.size}, picked ${pick.length} across ${new Set(pick.map((p) => p.brand)).size} brands (excluded ${exclude.size} previously tested)`);

const API = 'http://localhost:4010/api'; const res = []; let i = 0; const t0 = Date.now();
await Promise.all(Array.from({ length: 3 }, async () => {
  while (i < pick.length) {
    const c = pick[i++]; const t = Date.now(); const row = { id: c.id, url: c.url, brand: c.brand, title: c.title };
    try {
      const rv = await fetch(`${API}/resolve?url=${encodeURIComponent(c.url)}`, { signal: AbortSignal.timeout(60000) });
      if (!rv.ok) row.error = `CLIQ lookup failed (${rv.status})`;
      else {
        await fetch(`${API}/products/${c.id}/report${REFRESH ? '?refresh=true' : ''}`, { signal: AbortSignal.timeout(240000) });
        const b = await (await fetch(`${API}/products/${c.id}`)).json();
        Object.assign(row, { price: b.anchor?.price, mrp: b.anchor?.mrp, color: b.anchor?.color, image: b.anchor?.image, garment: b.anchor?.garment });
        for (const k of ['myntra', 'ajio']) {
          const m = b.competitors?.[k] || {}; const p = m.product || m.nearest || {};
          row[k] = { level: m.verification?.level ?? null, status: m.status, rejectedBy: m.rejectedBy ?? null,
            score: m.verification?.score ?? m.nearest?.garmentScore ?? null, dE: m.verification?.dE ?? null,
            title: p.title ?? null, price: p.price ?? null, mrp: p.mrp ?? null, url: p.url ?? null, image: p.image ?? null };
        }
      }
    } catch (e) { row.error = e.message; }
    row.seconds = Number(((Date.now() - t) / 1000).toFixed(1)); res.push(row);
    if (res.length % 10 === 0) console.log(`batch ${res.length}/${pick.length} ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  }
}));
if (REFRESH) {
  const fresh = new Map(res.map((r) => [r.id, r]));
  res.splice(0, res.length, ...saved.map((r) => fresh.get(r.id) || r));
}
fs.writeFileSync(OUT.replace(/\.xlsx$/, '.json'), JSON.stringify(res, null, 1));

// ── Excel ──
const BUCKET = (m) => m?.level === 'verified' ? 'DITTO SKU' : m?.level === 'human' ? 'DITTO SKU (reviewer)' : m?.level === 'review' ? 'NEEDS REVIEW'
  : m?.status === 'matched' ? 'unchecked' : 'Not found';
const wb = new ExcelJS.Workbook(); wb.creator = 'PriceLens';
const ws = wb.addWorksheet('Results', { views: [{ state: 'frozen', ySplit: 1 }] });
ws.columns = [
  { header: '#', key: 'n', width: 5 }, { header: 'Brand', key: 'brand', width: 18 }, { header: 'CLIQ product', key: 'title', width: 44 },
  { header: 'CLIQ price', key: 'price', width: 11 }, { header: 'CLIQ MRP', key: 'mrp', width: 11 }, { header: 'CLIQ link', key: 'url', width: 14 },
  { header: 'Myntra result', key: 'mb', width: 16 }, { header: 'Myntra match %', key: 'ms', width: 13 }, { header: 'Myntra product', key: 'mt', width: 40 },
  { header: 'Myntra price', key: 'mp', width: 12 }, { header: 'Myntra MRP', key: 'mm', width: 11 }, { header: 'Myntra link', key: 'mu', width: 14 },
  { header: 'Ajio result', key: 'ab', width: 16 }, { header: 'Ajio match %', key: 'as', width: 12 }, { header: 'Ajio product', key: 'at', width: 40 },
  { header: 'Ajio price', key: 'ap', width: 11 }, { header: 'Ajio MRP', key: 'am', width: 11 }, { header: 'Ajio link', key: 'au', width: 14 },
  { header: 'Cheapest', key: 'cheap', width: 12 }, { header: 'Seconds', key: 'sec', width: 9 },
];
const link = (u) => (u ? { text: 'open', hyperlink: u } : null);
const pct = (m) => (m?.score != null && (m.level === 'verified' || m.level === 'review' || m.level === 'human') ? Math.round(m.score * 100) : null);
const shown = (m) => m?.level === 'verified' || m?.level === 'review' || m?.level === 'human';
res.forEach((r, idx) => {
  const prices = [['Tata CLIQ', r.price], ['Myntra', r.myntra?.level === 'verified' ? r.myntra.price : null], ['Ajio', r.ajio?.level === 'verified' ? r.ajio.price : null]].filter(([, v]) => typeof v === 'number');
  const cheap = prices.length > 1 ? prices.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : null;
  const row = ws.addRow({
    n: idx + 1, brand: r.brand, title: r.title, price: r.price, mrp: r.mrp, url: link(r.url),
    mb: r.error ? 'error' : BUCKET(r.myntra), ms: pct(r.myntra), mt: shown(r.myntra) ? r.myntra.title : null, mp: shown(r.myntra) ? r.myntra.price : null, mm: shown(r.myntra) ? r.myntra.mrp : null, mu: shown(r.myntra) ? link(r.myntra.url) : null,
    ab: r.error ? 'error' : BUCKET(r.ajio), as: pct(r.ajio), at: shown(r.ajio) ? r.ajio.title : null, ap: shown(r.ajio) ? r.ajio.price : null, am: shown(r.ajio) ? r.ajio.mrp : null, au: shown(r.ajio) ? link(r.ajio.url) : null,
    cheap, sec: r.seconds,
  });
  for (const [col, m] of [['mb', r.myntra], ['ab', r.ajio]]) {
    const cell = row.getCell(col); const b = BUCKET(m);
    const fill = b.startsWith('DITTO') ? 'FFC6EFCE' : b === 'NEEDS REVIEW' ? 'FFFFEB9C' : 'FFF2F2F2';
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } }; cell.font = { bold: b.startsWith('DITTO') };
  }
  for (const k of ['url', 'mu', 'au']) if (row.getCell(k).value) row.getCell(k).font = { color: { argb: 'FF0563C1' }, underline: true };
});
ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
ws.autoFilter = { from: 'A1', to: 'T1' };

const ok = res.filter((r) => !r.error);
const lv = (r, k) => r[k]?.level;
const cnt = (k, l) => ok.filter((r) => lv(r, k) === l).length;
const secs = ok.map((r) => r.seconds).sort((a, b) => a - b);
const anyDitto = ok.filter((r) => lv(r, 'myntra') === 'verified' || lv(r, 'ajio') === 'verified').length;
const bothDitto = ok.filter((r) => lv(r, 'myntra') === 'verified' && lv(r, 'ajio') === 'verified').length;
const sum = wb.addWorksheet('Summary');
sum.columns = [{ header: 'Measure', key: 'k', width: 44 }, { header: 'Value', key: 'v', width: 16 }];
[
  ['Products run', res.length],
  ['Errors', res.length - ok.length],
  ['Ditto SKU on at least one platform', anyDitto],
  ['Ditto SKU on both platforms', bothDitto],
  ['Myntra: ditto SKU', cnt('myntra', 'verified')],
  ['Myntra: needs review', cnt('myntra', 'review')],
  ['Ajio: ditto SKU', cnt('ajio', 'verified')],
  ['Ajio: needs review', cnt('ajio', 'review')],
  ['Seconds per product (median, 3 at a time)', secs[secs.length >> 1]],
  ['Seconds per product (90th percentile)', secs[Math.floor(secs.length * 0.9)]],
  ['Total run time (minutes)', Number(((Date.now() - t0) / 60000).toFixed(1))],
  ['Run at', new Date().toISOString()],
].forEach(([k, v]) => sum.addRow({ k, v }));
sum.getRow(1).font = { bold: true };
await wb.xlsx.writeFile(OUT);
console.log(`DONE ${res.length} | ditto >=1: ${anyDitto} | both: ${bothDitto} | myntra ${cnt('myntra', 'verified')} (+${cnt('myntra', 'review')} review) | ajio ${cnt('ajio', 'verified')} (+${cnt('ajio', 'review')} review) | p50 ${secs[secs.length >> 1]}s | saved ${OUT}`);
