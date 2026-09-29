// Recall audit: for every (product, platform) the pipeline did NOT verify,
// garment-check the top candidates the search returned, to find dittos it
// missed. Bounded (TOP_N by text rank; full gallery only for the best few) and
// incremental: results are written after every pair.
//
// Usage: node scripts/audit-recall.mjs <run.json> <out.json>   (API on :4010)
import fs from 'fs';
import { searchMyntra } from '../src/sources/myntra.mjs';
import { searchAjio } from '../src/sources/ajio.mjs';
import { buildQueries } from '../src/lib/normalize.mjs';
import { hardGates, cheapEvidence } from '../src/matching/evidence.mjs';
import { anchorGallery, garmentScore, garmentVector } from '../src/lib/garmentsim.mjs';
import { regionForGarment } from '../src/lib/imagecolor.mjs';

const TOP_N = 25, GALLERY_N = 5;
const [IN, OUT] = process.argv.slice(2);
const R = JSON.parse(fs.readFileSync(IN, 'utf8'));
const SRC = { myntra: searchMyntra, ajio: searchAjio };
const out = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
const done = new Set(out.map((o) => `${o.id}|${o.platform}`));
const t0 = Date.now();
for (const r of R) {
  // Verified and review pairs are already surfaced; recall is about the rest.
  const todo = ['myntra', 'ajio'].filter((k) => !['verified', 'review', 'human'].includes(r[k]?.level) && !done.has(`${r.id}|${k}`));
  if (!todo.length) continue;
  const a = (await (await fetch('http://localhost:4010/api/products/' + r.id)).json()).anchor;
  if (!a) continue;
  const region = regionForGarment(a.garment);
  const gallery = anchorGallery([a.image, ...(a.images || [])], region);
  for (const k of todo) {
    const qs = buildQueries(a); const byId = new Map();
    for (const q of [...(qs.shared || []), ...(qs.specific || [])]) {
      const p = await SRC[k](q).catch(() => ({ candidates: [] }));
      for (const c of p.candidates || []) byId.set(c.id, c);
    }
    // Brand is the one gate that cannot be wrong about a ditto; the others
    // (gender/garment/fit) are part of what this audit checks.
    const branded = [...byId.values()].map((c) => ({ c, g: hardGates(a, c) })).filter((x) => x.g.reasons.brand.ok);
    const ranked = (await Promise.all(branded.map(async (x) => ({ ...x, s: (await cheapEvidence(a, x.c, x.g)).score ?? 0 }))))
      .sort((p, q) => q.s - p.s).slice(0, TOP_N).map((x, rank) => ({ ...x, rank }));
    for (const x of ranked) garmentVector(x.c.image, region); // downloads in parallel; parses queue in the worker
    const hero = [];
    for (const x of ranked) { const s = await garmentScore({ ...gallery, size: 1 }, x.c.image, 1); if (s) hero.push({ ...x, h: s }); }
    hero.sort((p, q) => q.h.score - p.h.score);
    let best = null;
    for (const x of hero.slice(0, GALLERY_N)) {
      const s = await garmentScore(gallery, x.c.image, 0.9);
      if (s && (!best || s.score > best.s.score)) best = { ...x, s };
    }
    out.push({
      id: r.id, brand: r.brand, platform: k, outcome: r[k]?.level || r[k]?.rejectedBy || r[k]?.status,
      searched: byId.size, branded: branded.length, anchorImage: a.image,
      runnersUp: hero.slice(0, 3).map((x) => ({ hero: x.h.score, title: x.c.title, image: x.c.image, url: x.c.url, mrp: x.c.mrp })),
      best: best && {
        score: best.s.score, dE: best.s.dE, textRank: best.rank, title: best.c.title, image: best.c.image,
        url: best.c.url, mrp: best.c.mrp, anchorMrp: a.mrp, gatePass: best.g.pass,
        gateFail: Object.entries(best.g.reasons).filter(([, v]) => v?.ok === false).map(([key]) => key),
      },
    });
    fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
    const hits = out.filter((o) => o.best && o.best.score >= 0.9 && o.best.dE != null && o.best.dE <= 12).length;
    console.log(`pair ${out.length}  ${((Date.now() - t0) / 60000).toFixed(1)} min  candidate dittos so far: ${hits}`);
  }
}
console.log('DONE', out.length);
