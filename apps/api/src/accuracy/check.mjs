/**
 * How accurate the saved results are, measured against answers a person found
 * by looking at the shops.
 *
 * A check sheet holds one row per product and shop. PriceLens fills in what it
 * says; a person fills in what is right; scoring compares the two, one kind of
 * data at a time. Nothing is scored that nobody checked, and every figure
 * carries how many rows it rests on.
 */
import ExcelJS from 'exceljs';
import { toExportRow } from '../export/rows.mjs';
import { withSupplied } from '../matching/supplied.mjs';
import { sizeChartOf, sizeChartText } from '../matching/chart-store.mjs';
import { isProven, needsReview, notChecked } from '../matching/proof.mjs';
import { listingKey } from '../matching/verdicts.mjs';
import { readGrid } from '../import/grid.mjs';
import { regionForGarment } from '../lib/imagecolor.mjs';
import { detectGarment } from '../lib/normalize.mjs';
import { isObject } from '../lib/garmentsim.mjs';
import { readTime } from '../import/supplied-read.mjs';

const SITES = { myntra: 'Myntra', ajio: 'Ajio' };
const RESULTS = { matched: 'Matched', review: 'Waiting for review', not_checked: 'Not checked', no_match: 'No match found' };
const NOT_SOLD = /^\s*not (?:sold|listed|available|there|on)\b/i;
export const resultOf = (m) => (isProven(m) ? 'matched' : needsReview(m) ? 'review' : !m || notChecked(m) ? 'not_checked' : 'no_match');

const COLUMNS = [
  ['id', 'Tata CLiQ ID', 20], ['product', 'Product', 40], ['cliqUrl', 'Tata CLiQ link', 30], ['site', 'Site', 9],
  ['result', 'PriceLens result', 18], ['link', 'PriceLens link', 30], ['price', 'PriceLens price', 12], ['mrp', 'PriceLens MRP', 12], ['readAt', 'PriceLens price read at', 20],
  ['sizes', 'PriceLens sizes in stock', 22], ['fabric', 'PriceLens fabric', 24], ['chart', 'PriceLens size chart', 40],
  ['rightLink', 'Right link, or "Not sold there"', 34], ['rightPrice', 'Right price', 12], ['rightMrp', 'Right MRP', 12], ['rightSizes', 'Right sizes in stock', 22],
  ['rightFabric', 'Right fabric', 24], ['rightChart', 'Size chart right? (Yes or No)', 18], ['checkedAt', 'Checked at (year-month-day hour:minute)', 22],
];
const FILL = new Set(['rightLink', 'rightPrice', 'rightMrp', 'rightSizes', 'rightFabric', 'rightChart', 'checkedAt']);

/** What PriceLens says about one product on one site, in the sheet's words. */
function says(raw, site) {
  const cmp = withSupplied(raw), m = cmp.competitors?.[site], p = isProven(m) ? m.product : null;
  const row = p ? toExportRow(raw).competitors[site] : null;
  const chart = p ? sizeChartOf(cmp) : null;
  const cells = (chart?.rows ?? []).map((r) => {
    const of = Object.entries(r.cells).map(([axis, c]) => [axis.split('|')[0], sizeChartText(c.values?.[site])]).filter(([, v]) => v);
    return of.length ? `${r.size}: ${of.map(([a, v]) => `${a} ${v}`).join(', ')}` : null;
  }).filter(Boolean);
  return { result: resultOf(m), link: p?.url ?? null, listing: p ? listingKey(site, p) : null, price: p?.price ?? null, mrp: p?.mrp ?? null, readAt: row?.priceAt ?? null,
    sizes: row?.sizes?.inStock?.join(', ') || null, fabric: p ? m.attributes?.fabricComposition?.raw ?? null : null, chart: cells.join('\n') || null };
}

/** A sheet of `count` products picked at random from the saved results, ready to be checked. */
export async function buildCheckSheet(comparisons, count, random = Math.random) {
  const all = [...comparisons].filter((c) => c?.anchor?.id);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Check', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  ws.columns = COLUMNS.map(([key, header, width]) => ({ key, header, width }));
  ws.getRow(1).eachCell((c, i) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILL.has(COLUMNS[i - 1][0]) ? 'FFE11D48' : 'FF1F2937' } };
    c.alignment = { wrapText: true, vertical: 'middle' };
  });
  for (const cmp of all.slice(0, count)) {
    for (const [site, label] of Object.entries(SITES)) {
      const s = says(cmp, site);
      ws.addRow({ ...s, id: cmp.anchor.id, product: `${cmp.anchor.brand ?? ''} ${cmp.anchor.title ?? ''}`.trim(), cliqUrl: cmp.anchor.url ?? null, site: label, result: RESULTS[s.result] })
        .eachCell({ includeEmpty: false }, (c) => { c.alignment = { wrapText: true, vertical: 'top' }; });
    }
  }
  const how = wb.addWorksheet('How to check');
  how.getColumn(1).width = 110;
  for (const line of [
    'Fill the red columns only. Leave a cell empty if you did not check it.',
    'Right link: look for the product on that site yourself, even where PriceLens found nothing. Paste its address, or write "Not sold there".',
    'Right price, MRP, sizes and fabric: copy what the product page shows. Price and sizes change, so check them on the day the sheet was made.',
    'Size chart right?: compare the chart on the page with the PriceLens one and write Yes or No.',
    'Checked at: when you looked, in Indian time, like 2026-01-15 10:30.',
    'Then run: npm run accuracy -- --check <this file>',
  ]) how.addRow([line]).getCell(1).alignment = { wrapText: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** 95% range of a share, by Wilson's method: honest for small samples and for 0 and 100%. */
export function range95(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

const num = (v) => { const n = Number(String(v ?? '').replace(/[₹,\s]/g, '')); return v == null || !Number.isFinite(n) ? null : n; };
const sizeSet = (v) => String(v ?? '').split(/[,|/]+/).map((s) => s.trim().toUpperCase()).filter(Boolean).sort().join();
const words = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').split(' ').filter(Boolean).sort().join(' ');
const STALE_HOURS = 24;

/** Score a filled check sheet. The answers PriceLens is judged on are the ones written in the sheet. */
export async function scoreCheckSheet(buffer, filename) {
  const sheet = (await readGrid(buffer, filename)).find((s) => s.rows[0]?.cells.includes('Tata CLiQ ID') && s.rows[0].cells.includes('Site'));
  if (!sheet) throw new Error('This is not a check sheet. Make one with --sheet first.');
  const head = sheet.rows[0].cells;
  const col = Object.fromEntries(COLUMNS.map(([key, header]) => [key, head.indexOf(header)]));
  const kinds = Object.fromEntries(['price', 'mrp', 'sizes', 'fabric', 'chart'].map((k) => [k, { checked: 0, right: 0, wrong: [], missing: 0 }]));
  const matches = { checked: 0, exist: 0, found: 0, waiting: 0, notChecked: 0, missed: [], approved: 0, wrong: [], rightlyNone: 0, objects: { checked: 0, exist: 0, found: 0, approved: 0, wrong: 0 } };
  let moved = 0;
  for (const { row, cells } of sheet.rows.slice(1)) {
    const get = (k) => cells[col[k]] ?? null;
    const site = String(get('site') ?? '').toLowerCase(), rightLink = get('rightLink');
    if (!SITES[site] || rightLink == null) continue;
    const label = { row, id: get('id'), site: SITES[site] };
    const result = Object.keys(RESULTS).find((k) => RESULTS[k] === get('result')) ?? 'not_checked';
    const same = (link) => listingKey(site, { url: link, id: /\/(\d{6,})(?:\/buy)?(?:[?#]|$)/.exec(String(link))?.[1] ?? link });
    matches.checked++;
    const sold = !NOT_SOLD.test(String(rightLink));
    const right = result === 'matched' && sold && same(get('link')) === same(rightLink);
    if (sold) matches.exist++;
    if (result === 'matched') { matches.approved++; if (!right) matches.wrong.push(label); }
    if (isObject(regionForGarment(detectGarment(String(get('product') ?? '').replace(/\bpolo assn\b/i, ''))))) { // shoes and bags, on their own line
      const o = matches.objects;
      o.checked++; o.exist += sold; o.found += right; o.approved += result === 'matched'; o.wrong += result === 'matched' && !right;
    }
    if (right) matches.found++;
    else if (sold) {
      if (result === 'review') matches.waiting++;
      if (result === 'not_checked') matches.notChecked++;
      matches.missed.push({ ...label, result: RESULTS[result] });
    } else if (result === 'no_match') matches.rightlyNone++;
    if (!right) continue; // a price from the wrong listing is a wrong match, counted once

    let checkedAt = null;
    try { checkedAt = readTime(get('checkedAt')); } catch { /* scored without a time */ }
    const apart = checkedAt && get('readAt') ? Math.abs(Date.parse(checkedAt) - Date.parse(get('readAt'))) / 3600_000 : null;
    const judge = (kind, mine, theirs, ok) => {
      if (theirs == null || theirs === '') return;
      const k = kinds[kind];
      k.checked++;
      if (mine == null || mine === '') k.missing++;
      else if (ok) k.right++;
      else k.wrong.push({ ...label, says: String(mine), right: String(theirs) });
    };
    // A price read a day before the person looked may simply have changed.
    if (apart != null && apart > STALE_HOURS && (get('rightPrice') != null || get('rightSizes') != null)) moved++;
    else {
      judge('price', get('price'), get('rightPrice'), Math.abs(num(get('price')) - num(get('rightPrice'))) <= 1);
      judge('sizes', get('sizes'), get('rightSizes'), sizeSet(get('sizes')) === sizeSet(get('rightSizes')));
    }
    judge('mrp', get('mrp'), get('rightMrp'), Math.abs(num(get('mrp')) - num(get('rightMrp'))) <= 1);
    judge('fabric', get('fabric'), get('rightFabric'), words(get('fabric')) === words(get('rightFabric')));
    judge('chart', get('chart'), get('rightChart'), /^y/i.test(String(get('rightChart') ?? '')));
  }
  return { matches, kinds, notComparable: moved };
}

/** How much of the saved results is filled in and current. Says nothing about whether it is right. */
export function coverage(comparisons) {
  const out = {};
  for (const [site, label] of Object.entries(SITES)) {
    const c = out[label] = { products: 0, matched: 0, review: 0, no_match: 0, not_checked: 0, price: 0, priceToday: 0, sizes: 0, fabric: 0, chart: 0 };
    for (const cmp of comparisons) {
      if (!cmp?.anchor?.id) continue;
      const s = says(cmp, site);
      c.products++; c[s.result]++;
      if (s.result !== 'matched') continue;
      if (s.price != null) { c.price++; if (!toExportRow(cmp).competitors[site].priceOutdated) c.priceToday++; }
      for (const k of ['sizes', 'fabric', 'chart']) if (s[k]) c[k]++;
    }
  }
  return out;
}
