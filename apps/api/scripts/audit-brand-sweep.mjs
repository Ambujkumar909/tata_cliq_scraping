// Independent "does a ditto exist?" check for pairs where nothing was found.
//
// The engine and audit-recall.mjs share one blind spot: the engine's own search
// queries. This sweep deliberately does not use them. Per (product, platform):
// broader queries, 2x deeper result pages (Myntra; Ajio 100 vs 40), no text gates beyond the brand, every
// photo fingerprinted, and the full garment check (CLIQ's whole gallery) on the
// most photo-alike. Hits still need an eye check before they enter the truth.
//
// Usage: node scripts/audit-brand-sweep.mjs <pairs.json> <out.json>
//   pairs.json: [{ id, platform }]   (resumable: pairs already in out.json are skipped)
import fs from 'fs';
import { searchMyntra } from '../src/sources/myntra.mjs';
import { searchAjio } from '../src/sources/ajio.mjs';
import { fetchCliqAnchor, fetchCliqDetail } from '../src/sources/tatacliq.mjs';
import { detectGarment, detectGender, stripBrand, normalizeText } from '../src/lib/normalize.mjs';
import { anchorGallery, garmentScore } from '../src/lib/garmentsim.mjs';
import { fetchImageSignature, imageSimilarity, regionForGarment } from '../src/lib/imagesim.mjs';

const CHECK_TOP = Number(process.env.SWEEP_CHECK_TOP || 10);
const [IN, OUT] = process.argv.slice(2);
// SWEEP_PLATFORM=myntra|ajio: one process per host, so the two pacers never wait on each other.
const ONLY = process.env.SWEEP_PLATFORM;
const pairs = JSON.parse(fs.readFileSync(IN, 'utf8')).filter((p) => !ONLY || p.platform === ONLY);
const out = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
const done = new Set(out.map((o) => `${o.id}|${o.platform}`));
const SEARCH = {
  myntra: (q) => searchMyntra(q, { limit: 100, pages: 2 }),
  ajio: (q) => searchAjio(q, { limit: 100 }),
};
const sameBrand = (a, b) => {
  const x = normalizeText(a), y = normalizeText(b);
  return Boolean(x && y) && (x === y || x.includes(y) || y.includes(x));
};

for (const { id, platform } of pairs) {
  if (done.has(`${id}|${platform}`)) continue;
  const t0 = Date.now();
  const res = await fetchCliqAnchor(id);
  if (!res.ok) { console.log(`skip ${id}: CLIQ ${res.reason}`); continue; }
  const a = res.anchor;
  const d = await fetchCliqDetail(id).catch(() => ({}));
  const garment = detectGarment(stripBrand(a.title, a.brand)) || null;
  const region = regionForGarment(garment);
  const gender = a.gender || detectGender(`${a.brand} ${a.title}`) || '';
  const gw = garment === 'tshirt' ? 't-shirt' : garment || '';
  const colour = a.color ? normalizeText(a.color).split(' ').pop() : '';
  const brand = normalizeText(a.brand);
  // Myntra is paced hard (bot wall): two deep queries; Ajio: three.
  const qs = platform === 'myntra' ? [`${brand} ${gender} ${gw}`, `${brand} ${gw}`] : [`${brand} ${gender} ${gw}`, `${brand} ${gw}`, `${brand} ${colour} ${gw}`];
  const queries = [...new Set(qs.map((q) => q.replace(/\s+/g, ' ').trim()))];

  const pool = new Map();
  for (const q of queries) {
    const r = await SEARCH[platform](q).catch(() => ({ candidates: [] }));
    for (const c of r.candidates || []) if (c.image && sameBrand(a.brand, c.brand) && !pool.has(c.id)) pool.set(c.id, c);
  }
  const aSig = await fetchImageSignature(a.image, { region });
  const cands = [...pool.values()];
  // Fingerprints in small batches: hundreds of simultaneous image requests
  // would look like exactly the burst the CDNs throttle.
  const sigs = [];
  for (let i = 0; i < cands.length; i += 24) sigs.push(...await Promise.all(cands.slice(i, i + 24).map((c) => fetchImageSignature(c.image, { region }))));
  const ranked = cands.map((c, i) => ({ c, photo: imageSimilarity(aSig, sigs[i]).score ?? 0 }))
    .sort((x, y) => y.photo - x.photo).slice(0, CHECK_TOP);

  const gallery = anchorGallery([a.image, ...(d?.images || [])], region);
  const checked = [];
  for (const { c, photo } of ranked) {
    const g = await garmentScore(gallery, c.image, 1);
    checked.push({ id: c.id, url: c.url, image: c.image, title: c.title, photo: Number(photo.toFixed(3)), score: g?.score ?? null, dE: g?.dE ?? null });
  }
  checked.sort((x, y) => (y.score ?? 0) - (x.score ?? 0));
  const best = checked[0] || null;
  const hit = Boolean(best && best.score >= 0.90 && best.dE != null && best.dE <= 12);
  out.push({ id, platform, brand: a.brand, title: a.title, cliqImage: a.image, queries, pool: pool.size, hit, best, checked: checked.slice(0, 5), ms: Date.now() - t0 });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`${out.length}/${pairs.length} ${a.brand}/${platform} pool ${pool.size} best ${best?.score ?? '-'} dE ${best?.dE ?? '-'} ${hit ? 'HIT -> eye-check' : ''}`);
}
const hits = out.filter((o) => o.hit);
console.log(`DONE ${out.length} pairs | pool median ${out.map((o) => o.pool).sort((x, y) => x - y)[out.length >> 1]} | candidate dittos to eye-check: ${hits.length}`);
process.exit(0);
