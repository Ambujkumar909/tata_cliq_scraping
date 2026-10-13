/**
 * Listing stock — the sizes a competitor listing sells, and which are in
 * stock, as read off its product page and handed in.
 *
 * Ajio publishes sizes on the product page only, and that page refuses the
 * engine, so its size list arrives from a browser (POST /listings/…/sizes).
 * It is kept per LISTING, not on a comparison: a re-match rebuilds the
 * comparison, and every CLIQ size of a style points at the same listing.
 *
 * One JSON file under CACHE_DIR, like the verdicts: someone read these by hand.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listingKey } from './verdicts.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'listing-stock.json');

const entries = new Map(); // `${platform}|${id}` -> { platform, id, sizes: [{ size, available }], at }
try {
  if (existsSync(FILE)) for (const e of JSON.parse(readFileSync(FILE, 'utf8'))) entries.set(`${e.platform}|${e.id}`, e);
} catch (err) {
  console.warn('[listing-stock] could not read', FILE, err.message);
}

let writing = Promise.resolve();
function flush() {
  writing = writing.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeFile(`${FILE}.tmp`, JSON.stringify([...entries.values()], null, 1), 'utf8');
    await rename(`${FILE}.tmp`, FILE);
  }).catch((err) => console.warn('[listing-stock] write failed:', err.message));
  return writing;
}

/** `listing`: a product/candidate ({ id, url }) or a bare id — see listingKey(). */
export const getListingStock = (platform, listing) => entries.get(`${platform}|${listingKey(platform, listing)}`) || null;

export async function setListingStock(platform, listing, sizes, at = new Date().toISOString()) {
  const id = listingKey(platform, listing);
  entries.set(`${platform}|${id}`, { platform, id, sizes, at });
  await flush();
}

/** Sizes handed in before this store existed sat on the saved comparisons: carry them over once. */
export async function adoptListingStock(comparisons) {
  let adopted = 0;
  for (const [, cmp] of comparisons) {
    for (const [platform, m] of Object.entries(cmp?.competitors || {})) {
      const p = m?.product;
      if (!p?.id) continue;
      const id = listingKey(platform, p), raw = entries.get(`${platform}|${p.id}`);
      if (entries.has(`${platform}|${id}`)) continue;
      // from the comparison itself, or from an entry filed under a size-level id
      const sizes = p.stock?.length ? p.stock : raw?.sizes;
      if (!sizes?.length) continue;
      entries.set(`${platform}|${id}`, { platform, id, sizes, at: p.stockAt || raw?.at || new Date().toISOString() });
      if (raw && String(p.id) !== id) entries.delete(`${platform}|${p.id}`);
      adopted++;
    }
  }
  if (adopted) await flush();
  return adopted;
}
