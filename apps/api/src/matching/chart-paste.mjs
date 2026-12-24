/**
 * A size chart a person copied off a product page, read into the canonical
 * shape (see sizechart.mjs).
 *
 * The clipboard carries either the page's own table (HTML) or plain text with
 * one row per line. Both layouts shops use are read: a size per row with the
 * measurements across, and a measurement per row with the sizes across.
 *
 * Nothing is guessed. When the chart does not say whether it is in inches or
 * centimetres, or whether it measures the garment or the body, that comes back
 * as a question. A value that cannot be a measurement is an error, and an
 * error means the chart cannot be saved.
 */
import { parseMeasurement, unitOf } from '../lib/format.mjs';
import { canonicalAxis, canonicalSize, isPossible } from './sizechart.mjs';

export const MAX_PASTE = 200_000;
const MAX_ROWS = 60, MAX_COLS = 30;

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", ndash: '–', mdash: '–', frac12: '½', frac14: '¼', frac34: '¾', prime: '″' };
const plain = (html) => html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')
  .replace(/&(#?\w+);/g, (m, e) => ENTITIES[e.toLowerCase()] ?? (/^#\d+$/.test(e) ? String.fromCodePoint(Math.min(Number(e.slice(1)), 0x10ffff)) : m))
  .replace(/\s+/g, ' ').trim();

/** Every table in a piece of HTML, as rows of cell text. */
function htmlTables(html) {
  const src = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  return [...src.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map(([t]) =>
    [...t.matchAll(/<tr\b[\s\S]*?(?=<tr\b|<\/tbody|<\/thead|<\/table)/gi)]
      .map(([r]) => [...r.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)(?=<t[hd]\b|<\/tr|<\/t[hd]|$)/gi)].map((c) => plain(c[1])))
      .filter((r) => r.some(Boolean)));
}

/** Plain text: tabs, else pipes, else commas, else runs of two or more spaces. */
function textTable(text) {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/\u00a0/g, ' ').trimEnd()).filter((l) => l.trim());
  const splitter = lines.some((l) => l.includes('\t')) ? /\t/
    : lines.some((l) => l.includes('|')) ? /\|/
    : lines.filter((l) => l.includes(',')).length > 1 ? /,/ : / {2,}/;
  return lines.map((l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(splitter).map((c) => c.trim()));
}

const KNOWN_SIZE = /^(?:\d{0,2}X*S|M|\d{0,2}X*L|FREE|\d{1,3}(?:\.5)?|\d{1,2}-\d{1,2}[YM]|\d{1,2}[YM])$/;
const isSize = (s) => { const c = canonicalSize(String(s).replace(/\(.*\)$/, '')); return Boolean(c) && KNOWN_SIZE.test(c); };
const SIZE_HEAD = /^(?:(brand|uk|us|usa|eu|euro|european|india|indian|ind|standard|universal|international)\s+)?sizes?(?:\s*\(.*\))?$|^(uk|us|usa|eu|euro|ind)$/i;
const isLength = (h) => { const a = canonicalAxis(h); return Boolean(a) && !isSize(h) && !/^\d/.test(h) && /[a-z]{3}/i.test(h) && !SIZE_HEAD.test(h); };
const headUnit = (h) => unitOf((h.match(/[([]\s*(?:in\s+)?([^)\]]+)[)\]]\s*$/) || h.match(/\b(?:in\s+)?(inch|inches|cms?|centimet(?:er|re)s?)$/i) || [])[1]);

const transpose = (g) => Array.from({ length: Math.max(...g.map((r) => r.length)) }, (_, c) => g.map((r) => r[c] ?? ''));

/** Turn the grid so that sizes run down the side; null when no chart is in it. */
function orient(grid) {
  const score = (g) => {
    let best = null;
    for (let h = 0; h < Math.min(g.length - 1, 6); h++) {
      const heads = g[h];
      const lengths = heads.filter((c, i) => i > 0 && isLength(c)).length;
      const sizes = g.slice(h + 1).filter((r) => isSize(r[0])).length;
      if (lengths && sizes && (!best || lengths * sizes > best.score)) best = { h, score: lengths * sizes };
    }
    return best;
  };
  const t = transpose(grid);
  const a = score(grid), b = score(t);
  if (!a && !b) return null;
  return a && (!b || a.score >= b.score) ? { head: grid[a.h], body: grid.slice(a.h + 1), above: grid.slice(0, a.h) }
    : { head: t[b.h], body: t.slice(b.h + 1), above: t.slice(0, b.h) };
}

/**
 * @param {{ text?: string, html?: string, unit?: 'inch'|'cm', basis?: 'garment'|'body' }} input
 * @returns {{ savable: boolean, questions: string[], errors: string[], warnings: string[],
 *   unit: string|null, basis: string|null, columns: string[], rows: object[], guide: object|null }}
 */
export function readPastedChart({ text = '', html = '', unit = null, basis = null } = {}) {
  const out = { savable: false, questions: [], errors: [], warnings: [], unit: null, basis: null, columns: [], rows: [], guide: null };
  const fail = (m) => { out.errors.push(m); return out; };
  text = String(text ?? ''); html = String(html ?? '');
  if (!text.trim() && !html.trim()) return fail('Paste the size chart first.');
  if (text.length > MAX_PASTE || html.length > MAX_PASTE) return fail('That is more than a size chart. Copy only the chart table.');

  const grids = [...(/<table\b/i.test(html) ? htmlTables(html) : []), ...(text.trim() ? [textTable(text)] : []), ...(!text.trim() && !/<table\b/i.test(html) ? [textTable(plain(html))] : [])];
  let found = null;
  for (const g of grids) {
    if (!g.length || g.length > MAX_ROWS * 2 || Math.max(...g.map((r) => r.length)) > MAX_ROWS) continue;
    found = orient(g);
    if (found) break;
  }
  if (!found) return fail('No size chart found. Copy the whole table, with its headings and its sizes.');
  const { head, body, above } = found;
  if (body.length > MAX_ROWS || head.length > MAX_COLS) return fail('That table is larger than a size chart. Copy only the chart table.');

  // What the words around the table say about it.
  const around = `${above.flat().join(' ')} ${plain(html.replace(/<table\b[\s\S]*<\/table>/gi, ' '))} ${head[0]}`;
  const said = (re1, re2) => { const a = re1.test(around), b = re2.test(around); return a === b ? null : a ? 0 : 1; };
  const aroundUnit = ['inch', 'cm'][said(/\binch(?:es)?\b/i, /\bcms?\b|centimet/i)] ?? null;
  const aroundBasis = ['garment', 'body'][said(/garment\s+measure/i, /body\s+measure|to fit/i)] ?? null;

  const cols = head.map((h, i) => ({ h, i })).slice(1).filter(({ h }) => h);
  const brandCol = cols.find(({ h }) => /^brand\s+size/i.test(h))?.i;
  const scaleCol = (re) => cols.find(({ h }) => re.test(h))?.i;
  const uk = scaleCol(/^(uk|ind|indian?)(\s+size)?$/i), us = scaleCol(/^usa?(\s+size)?$/i), euro = scaleCol(/^(eu|euro|european)(\s+size)?$/i);
  const lengths = cols.filter(({ h }) => isLength(h)).map((c) => ({ ...c, unit: headUnit(c.h), said: /\bto fit\b|\bbody\b(?!\s+length)/i.test(c.h) ? 'body' : /\bgarment\b(?!\s+length)/i.test(c.h) ? 'garment' : null }));

  const cellUnits = new Set(body.flatMap((r) => lengths.map(({ i }) => unitOf(String(r[i] ?? '').replace(/^[\d.\s/½¼¾–-]+(?:to[\d.\s]+)?/, '')))).filter(Boolean));
  const needUnit = lengths.some((c) => !c.unit);
  const wholeUnit = unit ?? aroundUnit ?? (cellUnits.size === 1 ? [...cellUnits][0] : null);
  if (needUnit && !wholeUnit) out.questions.push('unit');
  const wholeBasis = basis ?? aroundBasis;
  if (lengths.some((c) => !c.said) && !wholeBasis) out.questions.push('basis');
  out.unit = wholeUnit ?? lengths.find((c) => c.unit)?.unit ?? null;
  out.basis = wholeBasis ?? lengths.find((c) => c.said)?.said ?? null;
  out.columns = lengths.map(({ h }) => h);

  const table = [], seen = new Set();
  const dimensions = [];
  for (const r of body) {
    if (!r.some(Boolean)) continue;
    const size = String(r[0] ?? '').trim();
    if (!isSize(size)) {
      if (lengths.some(({ i }) => parseMeasurement(r[i]))) out.errors.push(`"${size || 'A blank cell'}" is not a size.`);
      continue;
    }
    const key = canonicalSize(size);
    if (seen.has(key)) { out.errors.push(`Size ${size} appears twice.`); continue; }
    seen.add(key);
    const shown = { size, brandSize: brandCol != null ? r[brandCol] || null : null, values: {} };
    const row = { size, brandSize: shown.brandSize ?? size, available: null, measurements: {}, basis: {} };
    for (const c of lengths) {
      const raw = String(r[c.i] ?? '').trim();
      if (!raw || /^(?:-|–|—|na|n\/a|nil)$/i.test(raw)) continue;
      shown.values[c.h] = raw;
      const u = c.unit ?? wholeUnit;
      const v = parseMeasurement(raw, u ?? 'inch');
      const { axis } = canonicalAxis(c.h);
      if (!v || /[a-z]{4,}/i.test(raw.replace(/inch(?:es)?|centimet(?:er|re)s?/gi, ''))) { out.errors.push(`${axis} in ${size} is "${raw.slice(0, 40)}", which is not a measurement.`); continue; }
      if (u) {
        const inches = [v.lo, v.hi].map((x) => (u === 'cm' ? x / 2.54 : x));
        if (!inches.every((x) => isPossible(axis, x))) { out.errors.push(`${axis} in ${size} is ${raw} ${u === 'cm' ? 'cm' : 'inches'}, which can't be right. Check the number and the unit.`); continue; }
        row.measurements[c.h] = { [u]: v.value, ...(v.lo !== v.hi ? { [`${u}Range`]: [v.lo, v.hi] } : {}) };
        row.basis[c.h] = c.said ?? wholeBasis ?? 'garment';
        if (!dimensions.includes(c.h)) dimensions.push(c.h);
      }
    }
    if (uk != null || us != null || euro != null) row.scales = { uk: r[uk] || null, us: r[us] || null, euro: r[euro] || null };
    out.rows.push(shown);
    if (Object.keys(row.measurements).length) table.push(row);
  }

  // A chart normally grows with the size. One that does not is probably a
  // slip in the copying: say so and let the person look.
  for (const c of lengths) {
    const seq = table.map((r) => ({ size: r.size, m: r.measurements[c.h] })).filter((x) => x.m).map((x) => ({ size: x.size, v: x.m.inch ?? x.m.cm }));
    const up = seq.filter((x, i) => i && x.v > seq[i - 1].v).length, down = seq.filter((x, i) => i && x.v < seq[i - 1].v);
    if (up > down.length && down.length) out.warnings.push(`${canonicalAxis(c.h).axis} gets smaller at ${down[0].size}. Check that number.`);
  }
  if (!out.rows.length) out.errors.push('No sizes found in the table.');
  out.guide = !out.questions.length && table.length
    ? { imageUrl: null, dimensions, table, units: [...new Set(table.flatMap((r) => Object.values(r.measurements).flatMap((m) => Object.keys(m).filter((k) => k === 'inch' || k === 'cm'))))], rows: table.length }
    : null;
  if (!out.questions.length && !table.length && !out.errors.length) out.errors.push('No measurements found in the table.');
  out.savable = Boolean(out.guide) && !out.errors.length;
  if (!out.savable) out.guide = null;
  return out;
}
