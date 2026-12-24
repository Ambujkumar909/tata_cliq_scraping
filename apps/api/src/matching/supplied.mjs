/**
 * Ajio data that arrived as a file, and how it joins a comparison.
 *
 * Nothing is overwritten. Every file's readings are kept beside each other,
 * each with who supplied it and when it was read, and the value shown is
 * worked out when a comparison is read:
 *
 *   - price, MRP, stock, sizes and rating: the newest reading, Ajio's own
 *     search included;
 *   - fabric, fit and wash care: the brand's own words.
 *
 * When two sources read at about the same time disagree, the product is
 * flagged for a person, with every value and its source. A value no source
 * gives stays missing. None of this can make a pair a match.
 *
 * One JSON file under CACHE_DIR. Taking a file back removes its readings, and
 * what stood before them shows again.
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.mjs';
import { attributeMatch, canonicalAttributes } from '../lib/attributes.mjs';
import { writeDurable, keepAside } from '../lib/durable.mjs';
import { decide, decisionOn } from './decisions.mjs';
import { listingKey } from './verdicts.mjs';
import { summarize } from './proof.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'supplied-data.json');
/** Readings kept per product and source: the current one, and enough before it to take a file back. */
const KEEP = 5;

const files = new Map();    // id -> { id, kind, source, filename, by, at, counts }
const readings = new Map(); // listing -> [{ fileId, kind, source, readAt, values }], newest first
let version = 0;            // changes whenever a reading does, so worked-out comparisons are redone

try {
  if (existsSync(FILE)) {
    const d = JSON.parse(readFileSync(FILE, 'utf8'));
    for (const f of d.files ?? []) files.set(f.id, f);
    for (const [k, v] of Object.entries(d.readings ?? {})) readings.set(k, v);
  }
} catch (err) {
  console.warn('[supplied-data] could not read', FILE, err.message, '| kept at', keepAside(FILE));
}

let writing = Promise.resolve();
function flush() {
  const run = writing.then(async () => {
    mkdirSync(DIR, { recursive: true });
    await writeDurable(FILE, JSON.stringify({ files: [...files.values()], readings: Object.fromEntries(readings) }));
  });
  writing = run.catch((err) => console.warn('[supplied-data] write failed:', err.message));
  return run;
}

const LABELS = { price: 'Selling price', mrp: 'MRP', discountPercent: 'Discount', inStock: 'Stock', sizes: 'Sizes in stock', rating: 'Rating', ratingCount: 'Number of ratings', fabric: 'Fabric', fit: 'Fit', washCare: 'Wash care' };
const alike = (field, a, b) => {
  if (field === 'price' || field === 'mrp') return Math.abs(a - b) <= 1;
  if (field === 'discountPercent') return Math.abs(a - b) <= 1;
  if (field === 'rating') return Math.abs(a - b) <= 0.3;
  if (field === 'sizes') return [...a].map((s) => s.toUpperCase()).sort().join() === [...b].map((s) => s.toUpperCase()).sort().join();
  return typeof a === 'string' ? a.toLowerCase() === String(b).toLowerCase() : a === b;
};
const TITLE = 'Ajio listing title';
const filled = (values) => Object.entries(values).filter(([, v]) => v != null);

/** What saving these rows would change: a value this source gave earlier that is now different. */
export function changesFrom(source, rows) {
  const changes = [];
  for (const r of rows) {
    const before = readings.get(r.listing)?.find((x) => x.source === source);
    if (!before) continue;
    for (const [field, to] of filled(r.values)) {
      // A discount follows from the price and MRP, which are listed themselves.
      if (field === 'discountPercent' && r.values.price != null) continue;
      const from = before.values[field];
      if (from != null && !alike(field, from, to)) changes.push({ row: r.row, listing: r.listing, field: LABELS[field], from, to, fromReadAt: before.readAt, toReadAt: r.readAt ?? null });
    }
  }
  return changes;
}

export async function saveSupplied({ kind, source, filename, by, counts }, rows) {
  const at = new Date().toISOString();
  const file = { id: createHash('sha256').update(`${at}|${filename}|${source}|${files.size}`).digest('hex').slice(0, 16), kind, source, filename, by: by ?? null, at, ...counts };
  files.set(file.id, file);
  for (const r of rows) {
    if (!filled(r.values).length) continue;
    const list = readings.get(r.listing) ?? [];
    list.push({ fileId: file.id, kind, source, readAt: r.readAt ?? at, values: Object.fromEntries(filled(r.values)) });
    list.sort((a, b) => b.readAt.localeCompare(a.readAt) || files.get(b.fileId).at.localeCompare(files.get(a.fileId).at));
    const seen = {};
    readings.set(r.listing, list.filter((x) => (seen[x.source] = (seen[x.source] ?? 0) + 1) <= KEEP));
  }
  version++;
  await flush();
  return file;
}

export const getFile = (id) => files.get(id) ?? null;
export const listFiles = () => [...files.values()].sort((a, b) => b.at.localeCompare(a.at));

export async function removeFile(id) {
  if (!files.delete(id)) return false;
  for (const [k, list] of readings) {
    const left = list.filter((r) => r.fileId !== id);
    if (left.length) readings.set(k, left); else readings.delete(k);
  }
  version++;
  await flush();
  return true;
}

const useKey = (listing, field) => `use|${listing}|${field}`;
/** The source a person chose for a field of a listing. Every later reading from it is used, while it stays current. */
export async function chooseSource(listing, field, source, by) {
  await decide(useKey(listing, field), source, by);
  version++;
}

/** One value out of several readings: the source a person chose, else the newest; and the others that contradict it while still current. */
function choose(field, options, listing) {
  const have = options.filter((o) => o.value != null).sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')));
  if (!have.length) return null;
  const chosen = decisionOn(useKey(listing, field))?.answer, mine = chosen && have.find((o) => o.source === chosen);
  // A chosen source that has gone quiet does not hold back a newer reading.
  if (mine && (Date.parse(have[0].at) - Date.parse(mine.at)) / 3600_000 < config.priceMaxAgeHours) return { best: mine, conflict: null };
  const [best, ...rest] = have;
  const near = rest.filter((o) => (Date.parse(best.at) - Date.parse(o.at)) / 3600_000 < config.priceMaxAgeHours && !alike(field, best.value, o.value));
  const say = ({ value, source, at }) => ({ value, source, at });
  return { best, conflict: near.length ? { field, label: LABELS[field], values: [best, ...near].map(say) } : null };
}

const done = new WeakMap(); // comparison -> { version, out }, so a list of thousands works each out once

/** A saved comparison with the supplied Ajio data in it; the same object when there is none. */
export function withSupplied(cmp) {
  const m = cmp?.competitors?.ajio;
  if (!readings.size || m?.status !== 'matched' || !m.product || m.product.sources) return cmp;
  const hit = done.get(cmp);
  if (hit?.version === version) return hit.out;
  const list = readings.get(listingKey('ajio', m.product));
  const out = list ? merge(cmp, m, list) : cmp;
  done.set(cmp, { version, out });
  return out;
}

function merge(cmp, m, list) {
  // One reading per source: a source's older file is history, not a second opinion.
  const listing = listingKey('ajio', m.product);
  const latest = list.filter((r, i) => list.findIndex((o) => o.source === r.source) === i);
  const p = { ...m.product, sources: {} };
  const conflicts = [];
  const readFromAjio = m.product.priceAt ?? cmp.matchedAt ?? null;
  const pick = (field, own = null) => {
    const c = choose(field, [
      ...(own != null ? [{ value: own, source: 'Ajio search', at: readFromAjio, own: true }] : []),
      ...latest.filter((r) => r.kind === 'supplier').map((r) => ({ value: r.values[field], source: r.source, at: r.readAt, fileId: r.fileId, from: r })),
    ], listing);
    if (c?.conflict) conflicts.push(c.conflict);
    if (c && !c.best.own) p.sources[field] = { source: c.best.source, at: c.best.at };
    return c?.best ?? null;
  };

  const price = pick('price', m.product.price);
  if (price && !price.own) {
    p.price = price.value; p.priceAt = price.at;
    // Price, MRP and discount are one offer: they come from the same reading.
    if (price.from.values.mrp != null) { p.mrp = price.from.values.mrp; p.sources.mrp = p.sources.price; }
    p.discountPercent = p.mrp >= p.price ? ((p.mrp - p.price) / p.mrp) * 100 : null;
  }
  const mrp = choose('mrp', [{ value: m.product.mrp, source: 'Ajio search', at: readFromAjio }, ...latest.map((r) => ({ value: r.values.mrp, source: r.source, at: r.readAt }))], listing);
  if (mrp?.conflict) conflicts.push(mrp.conflict);

  const stock = pick('inStock', m.product.inStock);
  if (stock) { p.inStock = stock.value; p.stockAt = stock.at; }
  const sizes = pick('sizes');
  if (sizes) p.sizes = sizes.value;
  const rating = pick('rating', m.product.rating);
  if (rating && !rating.own) { p.rating = rating.value; p.ratingCount = rating.from.values.ratingCount ?? null; }

  const out = { ...m, product: p };
  const brand = latest.find((r) => r.kind === 'brand');
  if (brand) {
    const { fabric, fit, washCare } = brand.values;
    const said = canonicalAttributes(p, { attributes: { ...(fabric && { Fabric: fabric }), ...(fit && { Fit: fit }), ...(washCare && { 'Wash Care': washCare }) } });
    const mark = { source: brand.source, at: brand.readAt };
    out.attributes = { ...m.attributes };
    const take = (field, value, keys) => {
      if (!value) return;
      const [k] = keys, before = m.attributes?.[k];
      const chosen = decisionOn(useKey(listing, field))?.answer;
      if (chosen === TITLE && before != null) return;
      if (chosen !== brand.source && before != null && String(before).toLowerCase() !== String(said[k]).toLowerCase()) {
        conflicts.push({ field, label: LABELS[field], values: [{ value, ...mark }, { value: before, source: TITLE, at: readFromAjio }] });
      }
      for (const x of keys) out.attributes[x] = said[x];
      p.sources[field] = mark;
    };
    take('fabric', fabric, ['material', 'fabricComposition', 'stretch']);
    take('fit', fit, ['fit']);
    take('washCare', washCare, ['washCare']);
    out.attributeDetail = attributeMatch(cmp.anchor?.attributes ?? {}, out.attributes);
  }
  if (conflicts.length) out.conflicts = conflicts;
  const competitors = { ...cmp.competitors, ajio: out };
  return { ...cmp, competitors, summary: { ...cmp.summary, ...summarize(cmp.anchor?.price, competitors) } };
}
