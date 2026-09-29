// Garment-parse throughput under realistic server-side image load.
// Usage: [GARMENT_SPIN=1] node scripts/bench-garment.mjs [n] [--load]
import fs from 'fs';
import { garmentVector, garmentStats } from '../src/lib/garmentsim.mjs';
import { fetchImageSignature } from '../src/lib/imagesim.mjs';
const n = Number(process.argv[2] || 30); const LOAD = process.argv.includes('--load');
const R = JSON.parse(fs.readFileSync('data/audit-batch-80b.json', 'utf8'));
const all = [...new Set(R.flatMap((r) => [r.image, r.myntra?.image, r.ajio?.image]).filter(Boolean))];
const urls = all.slice(0, n), side = all.slice(n, n + 120);
await garmentVector(urls[0], 'top');
let stop = false, sigs = 0;
// What the server does beside parsing: fingerprint many candidate photos at once.
const loaders = LOAD ? Array.from({ length: 6 }, async (_, w) => { for (let i = w; !stop && i < side.length; i += 6) { await fetchImageSignature(side[i], { region: 'top' }); sigs++; } }) : [];
const t = Date.now();
const out = await Promise.all(urls.slice(1).map((u) => garmentVector(u, 'top')));
const ms = Date.now() - t; stop = true; await Promise.all(loaders);
console.log(`spin=${process.env.GARMENT_SPIN === "1" ? "on" : "off"} load=${LOAD}: ${out.filter(Boolean).length}/${urls.length - 1} in ${(ms / 1000).toFixed(1)} s -> ${Math.round(ms / (urls.length - 1))} ms/image | per-parse ${garmentStats().msPerParse} ms | side fingerprints ${sigs}`);
