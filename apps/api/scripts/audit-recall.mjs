// Usage: node scripts/audit-recall.mjs <run.json> <out.json>  (API must be running on :4010)
// Recall audit: for every (product, platform) NOT verified, garment-check every
// candidate the search returned, to find dittos the pipeline missed.
import fs from 'fs';
import { searchMyntra } from '../src/sources/myntra.mjs';
import { searchAjio } from '../src/sources/ajio.mjs';
import { buildQueries } from '../src/lib/normalize.mjs';
import { hardGates } from '../src/matching/evidence.mjs';
import { anchorGallery, garmentScore, garmentVector } from '../src/lib/garmentsim.mjs';
import { regionForGarment } from '../src/lib/imagecolor.mjs';
const [IN, OUT] = process.argv.slice(2);
const R = JSON.parse(fs.readFileSync(IN, 'utf8'));
const SRC = { myntra: searchMyntra, ajio: searchAjio };
const out = []; const t0 = Date.now(); let n = 0;
for (const r of R) {
  const todo = ['myntra', 'ajio'].filter((k) => r[k]?.level !== 'verified');
  if (!todo.length) continue;
  const b = await (await fetch('http://localhost:4010/api/products/' + r.id)).json();
  const a = b.anchor; if (!a) continue;
  const region = regionForGarment(a.garment);
  const gallery = anchorGallery([a.image, ...(a.images || [])], region);
  for (const k of todo) {
    const qs = buildQueries(a); const byId = new Map();
    for (const q of [...(qs.shared || []), ...(qs.specific || [])]) { const p = await SRC[k](q).catch(() => ({ candidates: [] })); for (const c of p.candidates || []) byId.set(c.id, c); }
    // Brand-matched candidates only (brand is the one gate that is never wrong
    // about a ditto); the other gates are exactly what we are auditing.
    const cands = [...byId.values()].filter((c) => { const g = hardGates(a, c); return !g.reasons?.brand || g.pass || (g.reasons.brand?.score ?? 1) >= 0.8; });
    // Cheap pass: hero vs hero for all; full gallery only for the top 6.
    const hero = [];
    for (const c of cands) { const s = await garmentScore({ ...gallery, size: 1 }, c.image, 1); if (s) hero.push({ c, s }); }
    hero.sort((x, y) => y.s.score - x.s.score);
    let best = null;
    for (const h of hero.slice(0, 6)) { const s = await garmentScore(gallery, h.c.image, 0.9); if (!best || s.score > best.s.score) best = { c: h.c, s, gate: hardGates(a, h.c) }; }
    out.push({ id: r.id, brand: r.brand, platform: k, outcome: r[k]?.level || r[k]?.rejectedBy || r[k]?.status, cands: cands.length,
      best: best && { score: best.s.score, dE: best.s.dE, title: best.c.title, image: best.c.image, url: best.c.url, mrp: best.c.mrp, gatePass: best.gate.pass, gateWhy: best.gate.pass ? null : Object.keys(best.gate.reasons || {}).filter((x) => best.gate.reasons[x]?.ok === false).join(',') },
      anchorImage: a.image });
    n++;
    if (n % 10 === 0) console.log(`recall ${n} pairs, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  }
}
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
const hit = out.filter((o) => o.best && o.best.score >= 0.9 && o.best.dE != null && o.best.dE <= 12);
console.log(`DONE ${out.length} pairs; candidate dittos found by sweep: ${hit.length}`);
