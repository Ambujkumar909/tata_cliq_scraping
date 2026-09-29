// Re-score a hand-labelled audit set with the CURRENT garment pipeline and
// report what the production decision rule would do with it. The truth labels
// (S = same product, U = unsure, D = different) were assigned by eye.
//
// Usage: node scripts/audit-calibrate.mjs [data/audit-ditto-80.json]
//        GARMENT_SEG_SIZE=256 node scripts/audit-calibrate.mjs   (compare sizes)
import fs from 'fs';
import { anchorGallery, garmentScore } from '../src/lib/garmentsim.mjs';
import { regionForGarment } from '../src/lib/imagecolor.mjs';
import { detectGarment, stripBrand } from '../src/lib/normalize.mjs';
import { fetchCliqDetail } from '../src/sources/tatacliq.mjs';

const IN = process.argv[2] || 'data/audit-ditto-80.json';
const rows = JSON.parse(fs.readFileSync(IN, 'utf8'));
// Colour-NAME conflicts from the audit (the stricter 0.95 gate applies to these).
const CONFLICT = new Set(['26:ajio', '55:myntra', '55:ajio', '63:ajio']);
const t0 = Date.now(); const P = [];
for (const [i, r] of rows.entries()) {
  const pairs = ['myntra', 'ajio'].filter((k) => r[k]?.truth && r[k].image);
  if (!pairs.length) continue;
  const d = await fetchCliqDetail(r.id).catch(() => ({}));
  const garment = detectGarment(stripBrand(r.title || '', r.brand || '')) || r.garment;
  const g = anchorGallery([r.anchorImage || r.image, ...(d?.images || [])], regionForGarment(garment));
  for (const k of pairs) {
    const s = await garmentScore(g, r[k].image, 1);
    P.push({ id: `#${i + 1}${k[0]}`, t: r[k].truth, s: s?.score ?? null, dE: s?.dE ?? null, conflict: CONFLICT.has(`${i + 1}:${k}`), footwear: regionForGarment(garment) === 'footwear' });
  }
}
const decide = (p) => {
  if (p.s == null) return 'unchecked';
  if (p.s >= Math.max(p.conflict ? 0.95 : 0.92, p.dE > 6 ? 0.93 : 0) && p.dE != null && p.dE <= 12) return 'verified';
  if (p.s >= (p.footwear ? 0.8 : 0.85) && !(p.dE != null && p.dE > 20)) return 'review';
  return 'none';
};
for (const p of P) p.d = decide(p);
const S = P.filter((p) => p.t === 'S');
const tally = (l) => { const g = P.filter((p) => p.d === l); return `${l.padEnd(9)} ${String(g.length).padStart(3)}  (same ${g.filter((p) => p.t === 'S').length}, unsure ${g.filter((p) => p.t === 'U').length}, different ${g.filter((p) => p.t === 'D').length})`; };
console.log(`segmentation size ${process.env.GARMENT_SEG_SIZE || 512} | ${P.length} pairs in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
['verified', 'review', 'none', 'unchecked'].forEach((l) => console.log('  ' + tally(l)));
const v = S.filter((p) => p.d === 'verified').length, rv = S.filter((p) => p.d === 'review').length;
console.log(`  true dittos ${S.length}: auto ${v} (${Math.round((v / S.length) * 100)}%), with review ${v + rv} (${Math.round(((v + rv) / S.length) * 100)}%)`);
console.log(`  WRONG auto-verified: ${P.filter((p) => p.d === 'verified' && p.t === 'D').map((p) => p.id).join(', ') || 'none'}`);
if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify(P, null, 1));
