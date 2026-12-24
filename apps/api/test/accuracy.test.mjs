// The accuracy check itself: a wrong match is never scored as found, what nobody
// checked is never counted, and new recall paths keep the strict proof.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-accuracy-'));
const { buildCheckSheet, scoreCheckSheet, range95, coverage } = await import('../src/accuracy/check.mjs');
const { scoreRun } = await import('../scripts/accuracy.mjs');
const { rescueShortlist } = await import('../src/matching/matcher.mjs');

const now = new Date(Date.now() - 3600_000).toISOString();
const ajio = (code, price) => ({ status: 'matched', matchType: 'DITTO SKU', score: 0.9, verification: { level: 'verified' }, attributes: {}, product: { id: code, url: `https://www.ajio.com/x/p/${code}_blue`, brand: 'Acme', title: 'Men Shirt', price, mrp: 2000, priceAt: now } });
const cmp = (id, competitors) => ({ matchedAt: now, anchor: { id, brand: 'Acme', title: 'Shirt', price: 1000, mrp: 2000 }, summary: { prices: {}, matchedCount: 0 }, competitors });
const COMPARISONS = [
  cmp('MP1', { ajio: ajio('460000001', 900), myntra: { status: 'no_match' } }),
  cmp('MP2', { ajio: ajio('460000002', 900), myntra: { status: 'error' } }),
];

test('a check sheet goes out, comes back filled and is scored one kind at a time', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildCheckSheet(COMPARISONS, 10));
  const ws = wb.getWorksheet('Check'), head = ws.getRow(1).values;
  const set = (row, o) => { for (const [k, v] of Object.entries(o)) row.getCell(head.findIndex((h) => String(h).startsWith(k))).value = v; };
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const id = row.getCell(1).value, site = row.getCell(4).value;
    if (id === 'MP1' && site === 'Ajio') set(row, { 'Right link': 'https://www.ajio.com/other-words/p/460000001_blue?x=1', 'Right price': '₹950', 'Right MRP': 2000 });
    if (id === 'MP1' && site === 'Myntra') set(row, { 'Right link': 'https://www.myntra.com/a/b/c/12345678/buy' });
    if (id === 'MP2' && site === 'Ajio') set(row, { 'Right link': 'Not sold there', 'Right price': 900 });
  });
  const { matches: m, kinds } = await scoreCheckSheet(Buffer.from(await wb.xlsx.writeBuffer()), 'c.xlsx');
  assert.deepEqual([m.checked, m.exist, m.found, m.approved, m.wrong.length, m.missed.length], [3, 2, 1, 2, 1, 1]);
  assert.deepEqual([kinds.price.checked, kinds.price.right, kinds.price.wrong[0].right], [1, 0, '₹950'], 'the price of a wrong match is not scored as a price');
  assert.equal(kinds.mrp.right, 1);
  assert.equal(m.objects.checked, 0, 'no shoes or bags among them');
  assert.equal(kinds.fabric.checked, 0);
});

test('coverage counts what is filled in, and never calls an outage "not sold"', () => {
  const c = coverage(COMPARISONS);
  assert.deepEqual([c.Ajio.matched, c.Ajio.priceToday, c.Ajio.fabric], [2, 2, 0]);
  assert.deepEqual([c.Myntra.no_match, c.Myntra.not_checked], [1, 1]);
});

test('a run is scored on approved pairs only', () => {
  const s = scoreRun([{ id: 'A', ajio: { level: 'verified', url: 'https://www.ajio.com/p/1' }, myntra: { level: 'review', url: 'm/1' } }, { id: 'B', ajio: { level: 'verified', url: 'x/9' } }],
    { dittos: [{ id: 'A', k: 'ajio', url: 'www.ajio.com/p/1' }, { id: 'A', k: 'myntra', url: 'm/1' }, { id: 'B', k: 'ajio', url: 'x/1' }] });
  assert.deepEqual([s.exist, s.found.size, s.waiting.size, s.approved, s.unlabelled], [3, 1, 1, 2, 1]);
});

test('a pair a person called different counts as wrong, not as something to look at', () => {
  const s = scoreRun([{ id: 'A', ajio: { level: 'verified', url: 'x/1' } }, { id: 'B', ajio: { level: 'verified', url: 'x/2' } }], { dittos: [], different: [{ id: 'A', k: 'ajio', url: 'x/1' }] });
  assert.deepEqual([s.approved, s.wrong, s.unlabelled], [2, 1, 1]);
});

test('small samples get wide ranges', () => {
  const [lo, hi] = range95(64, 87);
  assert.ok(lo > 0.63 && lo < 0.65 && hi > 0.81 && hi < 0.83);
  assert.ok(range95(5, 5)[0] < 0.6);
});

test('a real pair with an unusual title is still photo-checked when its price and photo point at it', () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ i, mrp: i === 25 || i === 28 ? 2000 : 1500 }));
  const photo = new Map(items.map((x) => [x, x.i === 25 ? 0.9 : x.i === 28 ? 0.1 : x.i === 20 ? 0.99 : 0.5]));
  const picked = rescueShortlist(items, { photo, sameMrp: (x) => x.mrp === 2000 }).map((x) => x.i);
  assert.deepEqual(picked, [0, 1, 2, 3, 4, 5, 25], 'text top six, plus the photo-alike at the same MRP; not 20 (another MRP) or 28 (another photo)');
});
