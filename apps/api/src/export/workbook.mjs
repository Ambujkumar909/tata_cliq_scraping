/**
 * Excel export — the comparison store as a workbook a category manager can
 * open, sort and pivot without asking anyone for help.
 *
 * Two sheets, in the order the work actually happens:
 *
 *   1. Summary     — what was exported, under which filters, and the six
 *                    numbers that answer "how are we priced?". A spreadsheet
 *                    that does not state its own filters gets misread the
 *                    moment it is forwarded, so the filter block is part of
 *                    the deliverable, not decoration.
 *   2. Comparison  — one row per product: identity, the three platforms'
 *                    prices and discounts, the gap, and the recommendation.
 *
 * Formatting choices are functional: freeze panes and an autofilter because
 * these files get sorted; real number formats (not pre-formatted strings)
 * because a "₹1,299" text cell cannot be summed; conditional fills on the
 * position column because the eye finds red faster than it reads.
 */
import ExcelJS from 'exceljs';
import { CATEGORY_LABELS, GENDER_LABELS, PLATFORMS } from './rows.mjs';
import { canonicalSize } from '../matching/sizechart.mjs';
import { FIELDS, MISSING, SITE_NAMES } from './fields.mjs';

const CLIQ = 'E11D48';
const INK = '0F172A';
const MUTED = '64748B';
const BAND = 'F1F5F9';
// Three tiers, because a three-platform comparison has three answers: the
// cheapest, the dearest, and the one in between. Leaving the middle uncoloured
// made it read as "no data" next to two tinted cells.
const GREEN = '15803D';
const GREEN_BG = 'DCFCE7';
const AMBER = 'B45309';
const AMBER_BG = 'FEF3C7';
const RED = 'B91C1C';
const RED_BG = 'FEE2E2';

const MONEY = '"₹"#,##0';
const PCT = '0.0"%"';
// Discounts arrive as whole percents (55, not 0.55), so the percent sign is
// literal — Excel's own `0%` format would multiply them by a hundred.
const DISCOUNT = '0"%"';

/**
 * Column plan for the Comparison sheet, ordered as the question is asked:
 * what the product is, what the three platforms charge, who wins and by how
 * much, and what to do about it.
 *
 * Columns that do not change a decision are gone. Per-competitor MRP was three
 * near-identical copies of the CLIQ list price; rating, availability and raw
 * timestamps belong to the product page, not to a pricing analysis. Match
 * confidence and the pricing date went the same way: both describe how the row
 * was produced rather than what to do about it, and the engine already refuses
 * to publish a match it does not trust.
 *
 * "Cheapest on", "Dearest on", the rupee gap, the gap percentage and the price
 * index all went the same way — not because they were wrong, but because the
 * three-tier colour on the price block already says which platform is cheapest
 * and which is dearest, and the Recommendation states the gap in words. Six
 * columns restating what the reader can already see is noise, and noise is what
 * stops a sheet being scanned.
 */
/** "S, M, L (out of stock: XL)" — what a platform sells now, then what it lists but cannot ship. */
function sizesText(s) {
  if (!s) return null;
  const out = s.outOfStock.length ? `(out of stock: ${s.outOfStock.join(', ')})` : '';
  return [s.inStock.join(', '), out].filter(Boolean).join(' ');
}

const dayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const readOn = (at) => (at ? `read ${dayMonth.format(new Date(at))}` : 'read at an unknown time');
const plainValue = (v) => (v === true ? 'in stock' : v === false ? 'out of stock' : Array.isArray(v) ? v.join(', ') : String(v));

/** What a reader has to know before relying on this row: old prices, values from a file, and sources that disagree. */
function dataNotes(r) {
  const out = [];
  if (r.cliqPriceOutdated) out.push(`Tata CLiQ price is out of date (${readOn(r.cliqPriceAt)}).`);
  for (const { key, label } of PLATFORMS) {
    const c = r.competitors[key];
    if (c.price != null && c.priceOutdated) out.push(`${label} price is out of date (${readOn(c.priceAt)}).`);
    else if (c.priceSource) out.push(`${label} price is from ${c.priceSource} (${readOn(c.priceAt)}).`);
    for (const x of c.conflicts ?? []) out.push(`Check ${label}: ${x.label.toLowerCase()} is ${x.values.map((v) => `${plainValue(v.value)} from ${v.source}`).join(', and ')}.`);
  }
  return out.join(' ') || null;
}

function comparisonColumns({ source = false } = {}) {
  const cols = [
    // An import's export is read against the sheet that was uploaded, so each
    // row says which listing and which input row it answers, and whether that
    // row repeats a listing already answered above.
    ...(source ? [
      { header: 'Listing ID', key: 'id', width: 17, get: (r) => r.id },
      { header: 'Input row', key: 'sourceRow', width: 10, get: (r) => r.sourceRow },
      { header: 'Duplicate', key: 'duplicateOf', width: 18, get: (r) => (r.duplicateOf ? `Duplicate of ${r.duplicateOfSheet ? `${r.duplicateOfSheet.trim()} ` : ''}row ${r.duplicateOf}` : null) },
    ] : []),
    { header: 'Brand', key: 'brand', width: 18, get: (r) => r.brand },
    { header: 'Product', key: 'title', width: 44, get: (r) => r.title },
    { header: 'Category', key: 'category', width: 16, get: (r) => r.categoryLabel },
    { header: 'Gender', key: 'gender', width: 11, get: (r) => r.genderLabel },
    // Sizes per platform, in wearing order (XS → 5XL, then numeric): the ones
    // that can be bought now, then any that are listed but out of stock. One
    // merged column could not say which site sells which size. A competitor
    // cell is blank when no match was proven, and says so when the match's
    // size list could not be read.
    { header: 'Tata CLiQ Sizes', key: 'cliqSizes', width: 24, get: (r) => sizesText(r.cliqSizes), sizes: true },
  ];
  for (const { key, label } of PLATFORMS) {
    cols.push({
      header: `${label} Sizes`, key: `${key}Sizes`, width: 24, get: (r) => sizesText(r.competitors[key].sizes), sizes: true,
      note: (r) => (r.competitors[key].price != null && !r.competitors[key].sizes ? 'Not available' : null),
    });
  }
  cols.push({ header: 'MRP', key: 'cliqMrp', width: 11, get: (r) => r.cliqMrp, fmt: MONEY });

  // The three selling prices, side by side and in a fixed order — this block is
  // the heart of the sheet, so nothing separates the columns being compared.
  cols.push(
    { header: 'Tata CLiQ', key: 'cliqPrice', width: 12, get: (r) => r.cliqPrice, fmt: MONEY, price: 'tatacliq' },
  );
  for (const { key, label } of PLATFORMS) {
    cols.push({
      header: label, key: `${key}Price`, width: 12,
      get: (r) => r.competitors[key].price, fmt: MONEY, price: key,
      // Why a price is missing, shown in its place.
      note: (r) => (r.competitors[key].price == null ? r.competitors[key].statusLabel : null),
    });
  }

  cols.push(
    { header: 'Position', key: 'position', width: 15, get: (r) => r.position },
    { header: 'Recommendation', key: 'recommendation', width: 62, get: (r) => r.recommendation },
  );

  // Discount on each platform, in the same platform order as the price block —
  // the second half of a price story. Two listings at ₹1,299 are not the same
  // offer when one is 20% off and the other 60%: the deep discounter has room
  // to cut again, which is what a merchandiser reads a discount column for.
  // They sit immediately before the links so the sheet ends on the two things
  // you leave it for: the numbers, then the pages they came from.
  cols.push(
    { header: 'Tata CLiQ Disc.', key: 'cliqDiscount', width: 11, get: (r) => r.cliqDiscount, fmt: DISCOUNT },
  );
  for (const { key, label } of PLATFORMS) {
    cols.push({
      header: `${label} Disc.`, key: `${key}Discount`, width: 11,
      get: (r) => r.competitors[key].discountPercent, fmt: DISCOUNT,
    });
  }

  cols.push({ header: 'Data Notes', key: 'dataNotes', width: 46, get: dataNotes, sizes: true });
  cols.push({ header: 'Tata CLiQ Link', key: 'cliqUrl', width: 11, get: (r) => r.cliqUrl, link: true });
  for (const { key, label } of PLATFORMS) {
    cols.push({ header: `${label} Link`, key: `${key}Url`, width: 11, get: (r) => r.competitors[key].url, link: true });
  }
  return cols;
}

function styleHeader(sheet, rowNumber, columnCount) {
  const row = sheet.getRow(rowNumber);
  row.height = 26;
  row.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  for (let c = 1; c <= columnCount; c++) {
    row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${CLIQ}` } };
  }
}

function writeComparisonSheet(wb, rows, sheetName, cols) {
  const sheet = wb.addWorksheet(sheetName, {
    views: [{ state: 'frozen', xSplit: cols.findIndex((c) => c.key === 'title') + 1, ySplit: 1 }],
  });
  sheet.columns = cols.map((c) => ({ key: c.key, width: c.width }));
  sheet.addRow(cols.map((c) => c.header));
  styleHeader(sheet, 1, cols.length);

  const at = (key) => cols.findIndex((c) => c.key === key) + 1;

  for (const r of rows) {
    const row = sheet.addRow(cols.map((c) => c.get(r) ?? null));
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (c.fmt) cell.numFmt = c.fmt;
      if (c.link && cell.value) {
        cell.value = { text: 'Open', hyperlink: String(cell.value) };
        cell.font = { color: { argb: 'FF2F80ED' }, underline: true };
      }
      // A blank price is not the same as a cheap one — say why it is blank.
      if (c.note) {
        const why = c.note(r);
        if (why) {
          cell.value = why;
          cell.font = { color: { argb: `FF${MUTED}` }, italic: true, size: 9 };
          cell.alignment = { horizontal: 'center' };
        }
      }
    });

    /**
     * Rank the price block by colour: cheapest green, middle orange, dearest
     * red. With the ranking columns removed this tinting IS the analysis — a
     * reader scans the three price cells and knows the answer without reading
     * a number, and the traffic-light order needs no legend to interpret.
     *
     * Equal prices are left untinted: at parity there is no winner to mark, and
     * colouring one of two identical numbers green would invent a difference.
     */
    const priced = cols.filter((c) => c.price)
      .map((c) => ({ col: c, v: c.get(r) }))
      .filter((x) => typeof x.v === 'number');
    if (priced.length > 1) {
      const lo = Math.min(...priced.map((x) => x.v));
      const hi = Math.max(...priced.map((x) => x.v));
      if (lo !== hi) {
        for (const { col, v } of priced) {
          const [bg, fg] = v === lo ? [GREEN_BG, GREEN] : v === hi ? [RED_BG, RED] : [AMBER_BG, AMBER];
          const cell = row.getCell(at(col.key));
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bg}` } };
          cell.font = { color: { argb: `FF${fg}` }, bold: true };
        }
      }
    }

    // The verdict word carries the same three colours, so the row reads
    // identically from either end.
    const posCell = row.getCell(at('position'));
    if (r.posture === 'undercut') {
      posCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${RED_BG}` } };
      posCell.font = { color: { argb: `FF${RED}` }, bold: true };
    } else if (r.posture === 'winning') {
      posCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${GREEN_BG}` } };
      posCell.font = { color: { argb: `FF${GREEN}` }, bold: true };
    } else if (r.posture === 'parity') {
      posCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${AMBER_BG}` } };
      posCell.font = { color: { argb: `FF${AMBER}` }, bold: true };
    }

    row.getCell(at('recommendation')).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(at('title')).alignment = { wrapText: true, vertical: 'top' };
    cols.forEach((c, i) => { if (c.sizes && !c.note?.(r)) row.getCell(i + 1).alignment = { wrapText: true, vertical: 'top' }; });
  }

  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return sheet;
}

/** Human sentence describing the filters, so the file explains itself. */
export function describeFilters(filters = {}) {
  const bits = [];
  if (filters.categories?.length) {
    bits.push(`Category: ${filters.categories.map((c) => CATEGORY_LABELS[c] || c).join(', ')}`);
  }
  if (filters.genders?.length) bits.push(`Gender: ${filters.genders.map((g) => GENDER_LABELS[g] || g).join(', ')}`);
  if (filters.brands?.length) bits.push(`Brand: ${filters.brands.join(', ')}`);
  if (filters.sizes?.length) bits.push(`Size: ${filters.sizes.join(', ')}`);
  if (filters.position && filters.position !== 'all') {
    bits.push(`Position: ${{ undercut: 'Competitor undercuts Tata CLiQ', winning: 'Tata CLiQ is cheapest', parity: 'Price parity' }[filters.position] || filters.position}`);
  }
  if (filters.matched === 'matched') bits.push('Only products with a competitor match');
  if (filters.matched === 'unmatched') bits.push('Only products with no competitor match');
  if (filters.freshOnly) bits.push('Only reports still within the freshness window');
  if (filters.minPrice != null || filters.maxPrice != null) {
    bits.push(`Tata CLiQ price ₹${filters.minPrice ?? 0} – ₹${filters.maxPrice ?? '∞'}`);
  }
  if (filters.q) bits.push(`Search: "${filters.q}"`);
  return bits.length ? bits.join('  ·  ') : 'Every saved comparison';
}

/**
 * Size Charts: one row per style, size and measurement, CLIQ beside each
 * proven twin. Sizes of one style are separate CLIQ listings with one chart,
 * so they share a block (their listing ids listed together). Only proven
 * platforms speak: a look-alike awaiting review has no chart here, as it has
 * no price. The difference is recomputed over exactly the values shown.
 */
const CHART_PLATFORMS = [['tatacliq', 'Tata CLiQ'], ...PLATFORMS.map(({ key, label }) => [key, label])];
const CHART_STATUS = { match: 'Same', single: 'One site only', incomparable: 'Not comparable' };
const CHART_WHY = {
  half_measure: 'One site looks measured flat, half the way round',
  unit_label: 'One site looks like centimetres labelled as inches',
  method: 'Too far apart to be the same kind of measurement',
};
/** Why a site has no chart here, in the reader's words. */
export const CHART_MISSING = {
  needs_chart: 'its own chart has not been added',
  charts_conflict: 'the saved charts disagree and need a decision',
  pending_review: 'waiting for the match to be reviewed',
  not_checked: 'the site could not be checked',
  chart_unreadable: 'could not be read this time',
  blocked: 'could not be read this time',
  page_unavailable: 'could not be read this time',
  no_table: 'published as a picture only',
  not_published: 'not published',
  one_size: 'not needed, it comes in one size',
};
/** The Ajio chart's value for one cell, taken out of the ones still to be written. */
function ajioCells(used, key, forAjio) {
  const m = used.get(key);
  used.delete(key);
  return m ? [m.inchRange ? `${m.inchRange[0]}–${m.inchRange[1]}` : m.inch, forAjio.source] : [null, null];
}
export function writeSizeChartSheet(wb, rows) {
  const blocks = new Map();
  for (const r of rows) {
    const sc = r.sizeChart;
    // The chart to use for the Ajio listing when it is not Ajio's own: its own
    // two columns, so nobody reads it as what Ajio publishes.
    const forAjio = r.ajioChart?.sizes?.length && !r.ajioChart.ajioOwn ? r.ajioChart : null;
    if (r.duplicateOf || r.unavailable || (!sc?.rows?.length && !forAjio)) continue;
    const key = `${r.brand}|${r.title}|${sc?.platforms}|${JSON.stringify(sc?.rows)}|${JSON.stringify(forAjio?.sizes)}`;
    const b = blocks.get(key) || blocks.set(key, { r, sc: sc ?? { rows: [], axes: [] }, forAjio, ids: [] }).get(key);
    b.ids.push(r.id);
  }
  if (!blocks.size) return;
  const sheet = wb.addWorksheet('Size Charts', { views: [{ state: 'frozen', xSplit: 5, ySplit: 1 }] });
  const head = ['Listing IDs', 'Brand', 'Product', 'Size', 'Measurement', 'Measures', ...CHART_PLATFORMS.map(([, l]) => `${l} (in)`), 'Difference (in)', 'Status', 'For Ajio (in)', 'Source of the Ajio chart', 'Note'];
  sheet.addRow(head);
  styleHeader(sheet, 1, head.length);
  const statusAt = head.indexOf('Status') + 1;
  const TONE = { major: [RED_BG, RED], minor: [AMBER_BG, AMBER], match: [GREEN_BG, GREEN] };
  // A range stays the range the site printed. A single value stays a number,
  // so the column still sorts and adds up.
  const shownValue = (v) => (v?.inchRange ? `${v.inchRange[0]}–${v.inchRange[1]}` : v?.inch ?? null);
  for (const { r, sc, forAjio, ids } of blocks.values()) {
    const used = new Map((forAjio?.sizes ?? []).flatMap((s) => s.measurements.map((m) => [`${canonicalSize(s.size)}|${m.name}|${m.measures}`, { ...m, size: s.size }])));
    // The products that share one Ajio chart say so, with the page it came from.
    const ajio = sc.sources?.ajio;
    const notes = [
      sc.summary?.headline,
      ajio?.via === 'pasted' ? `Ajio chart ${ajio.shared ? 'for this brand, category and fit, ' : ''}copied from the product page on ${String(ajio.at).slice(0, 10)}.` : null,
      ...CHART_PLATFORMS.filter(([k]) => CHART_MISSING[sc.unavailable?.[k]]).map(([k, l]) => `${l} chart: ${CHART_MISSING[sc.unavailable[k]]}.`),
      ...(sc.summary?.notes ?? []), ...(sc.problems ?? []),
    ].filter(Boolean).join(' ');
    let first = true;
    for (const row of sc.rows) for (const axis of sc.axes || []) {
      const cell = row.cells?.[axis.key];
      if (!cell || cell.status === 'na') continue;
      const status = cell.status === 'mismatch' ? (cell.severity === 'major' ? 'Different' : 'Slightly different') : CHART_STATUS[cell.status] ?? cell.status;
      const line = sheet.addRow([ids.join(', '), r.brand, r.title, row.size, axis.axis, axis.basis === 'body' ? 'Body' : 'Garment',
        ...CHART_PLATFORMS.map(([k]) => shownValue(cell.values?.[k])), cell.delta ?? null, status, ...ajioCells(used, `${row.size}|${axis.key}`, forAjio), first ? notes : CHART_WHY[cell.reason] ?? null]);
      line.eachCell((c) => { c.alignment = { vertical: 'top' }; });
      line.getCell(head.length).alignment = { vertical: 'top', wrapText: true };
      const tone = TONE[cell.severity ?? cell.status];
      if (tone) {
        line.getCell(statusAt).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${tone[0]}` } };
        line.getCell(statusAt).font = { bold: cell.status === 'mismatch', color: { argb: `FF${tone[1]}` } };
      }
      // A line above each product, so one chart reads as one block.
      if (first) line.eachCell({ includeEmpty: true }, (c) => { c.border = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } } }; });
      first = false;
    }
    // Sizes and measurements only the Ajio chart covers.
    for (const m of used.values()) {
      const line = sheet.addRow([ids.join(', '), r.brand, r.title, m.size, m.name, m.measures === 'body' ? 'Body' : 'Garment', ...CHART_PLATFORMS.map(() => null), null, null, shownValue(m), forAjio.source, first ? notes : null]);
      line.eachCell((c) => { c.alignment = { vertical: 'top' }; });
      line.getCell(head.length).alignment = { vertical: 'top', wrapText: true };
      first = false;
    }
  }
  sheet.columns.forEach((c, i) => { c.width = [22, 16, 40, 8, 18, 10, 13, 13, 13, 14, 18, 13, 30, 70][i] ?? 12; });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: head.length } };
}

/**
 * Every value about each product on each site, with its source where that is
 * not the site itself, and the reason wherever there is none.
 */
export function writeDetailsSheet(wb, rows) {
  const listed = rows.filter((r) => !r.duplicateOf && r.fields);
  if (!listed.length) return;
  const sheet = wb.addWorksheet('Details', { views: [{ state: 'frozen', xSplit: 4, ySplit: 1 }] });
  const keys = Object.keys(FIELDS);
  const head = ['Listing ID', 'Brand', 'Product', 'Site', ...Object.values(FIELDS), 'From another source'];
  sheet.columns = head.map((_, i) => ({ width: [19, 16, 36, 11, 11, 13, 10, 22, 13, 24, 14, 26, 44, 16, 44][i] }));
  sheet.addRow(head);
  styleHeader(sheet, 1, head.length);
  const quiet = { color: { argb: `FF${MUTED}` }, italic: true, size: 9 };
  for (const r of listed) for (const [site, { result, cells }] of Object.entries(r.fields)) {
    const elsewhere = keys.filter((k) => cells[k].source).map((k) => `${FIELDS[k]}: ${cells[k].source}`).join('; ');
    // A site without a match has one reason for all of it: said once.
    const line = sheet.addRow([r.id, r.brand, r.title, SITE_NAMES[site], ...(result === 'matched' ? keys.map((k) => cells[k].value ?? MISSING[cells[k].missing]) : [MISSING[result]]), result === 'matched' ? elsewhere || null : null]);
    if (result !== 'matched') { line.getCell(5).font = quiet; continue; }
    keys.forEach((k, i) => {
      const c = line.getCell(5 + i);
      if (cells[k].missing) c.font = quiet;
      else if (k === 'mrp' || k === 'price') c.numFmt = MONEY;
      else if (k === 'discount') c.numFmt = DISCOUNT;
    });
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: head.length } };
}

/** What is filled in and what is missing, per site and field. */
function writeCompletenessSheet(wb, { sites, reasons }) {
  const sheet = wb.addWorksheet('Filled and missing', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [12, 18, 14, 16, 20, 10, 70].map((width) => ({ width }));
  sheet.addRow(['Site', 'Data', 'Products', 'From the site', 'From another source', 'Missing', 'Why']);
  styleHeader(sheet, 1, 7);
  for (const s of Object.values(sites)) for (const f of Object.values(s.fields)) {
    const why = Object.entries(f.reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${reasons[k]}: ${n}`).join('. ');
    sheet.addRow([s.label, f.label, s.products, f.filled, f.otherSource, f.missing, why || null]);
  }
}

function writeSummarySheet(wb, rows, filters, meta) {
  const sheet = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  sheet.columns = [{ width: 34 }, { width: 18 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 16 }];

  const title = sheet.addRow(['Tata CLiQ price comparison']);
  title.font = { bold: true, size: 18, color: { argb: `FF${CLIQ}` } };
  title.height = 28;
  const sub = sheet.addRow([`Tata CLiQ vs Myntra vs Ajio  ·  generated ${new Date(meta.generatedAt).toLocaleString('en-IN')}`]);
  sub.font = { size: 10, color: { argb: `FF${MUTED}` } };
  const filterRow = sheet.addRow([describeFilters(filters)]);
  filterRow.font = { size: 10, italic: true, color: { argb: `FF${INK}` } };
  sheet.addRow([]);

  const section = (label) => {
    const r = sheet.addRow([label]);
    r.font = { bold: true, size: 12, color: { argb: `FF${INK}` } };
    r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${BAND}` } };
    return r;
  };
  const kpi = (label, value, fmt) => {
    const r = sheet.addRow([label, value]);
    r.getCell(1).font = { color: { argb: `FF${MUTED}` } };
    r.getCell(2).font = { bold: true, size: 12 };
    if (fmt) r.getCell(2).numFmt = fmt;
    return r;
  };

  const withMatch = rows.filter((r) => r.matchedCount > 0);
  const undercut = rows.filter((r) => r.posture === 'undercut');
  const winning = rows.filter((r) => r.posture === 'winning');
  const parity = rows.filter((r) => r.posture === 'parity');
  const sum = (list, f) => list.reduce((a, r) => a + (f(r) ?? 0), 0);
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);

  section('Coverage');
  kpi('Products in this export', rows.length);
  kpi('With at least one competitor match', withMatch.length);
  kpi('Match rate', pct(withMatch.length, rows.length), PCT);
  kpi('Compared within the saved period', rows.filter((r) => r.fresh).length);
  if (meta.unavailable) kpi('Not available on Tata CLiQ', meta.unavailable);
  if (meta.duplicates) kpi('Duplicate rows in the upload', meta.duplicates);
  sheet.addRow([]);

  // Where the extremes actually sit, by platform — the portfolio version of
  // the two columns the Comparison sheet now leads with.
  section('Cheapest and dearest site');
  const tallyBy = (key) => {
    const m = new Map();
    for (const r of rows) if (r[key]) m.set(r[key], (m.get(r[key]) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const head = sheet.addRow(['', 'Cheapest on', 'Dearest on']);
  head.font = { bold: true, size: 10, color: { argb: `FF${MUTED}` } };
  const dear = new Map(tallyBy('dearestPlatform'));
  for (const [platform, n] of tallyBy('cheapestPlatform')) {
    const r = sheet.addRow([platform, n, dear.get(platform) ?? 0]);
    r.getCell(1).font = { color: { argb: `FF${MUTED}` } };
    r.getCell(2).font = { bold: true, color: { argb: `FF${GREEN}` } };
    r.getCell(3).font = { bold: true, color: { argb: `FF${RED}` } };
  }
  kpi('Widest price spread on one product', rows.length ? Math.max(...rows.map((r) => r.priceSpread ?? 0)) : 0, MONEY);
  kpi('Average spread across the range', rows.length
    ? Math.round(sum(rows, (r) => r.priceSpread) / rows.filter((r) => r.priceSpread != null).length || 0) : 0, MONEY);
  sheet.addRow([]);

  section('Price position');
  kpi('Tata CLiQ is cheapest', winning.length);
  kpi('A competitor undercuts Tata CLiQ', undercut.length);
  kpi('Price parity', parity.length);
  kpi('Tata CLiQ cheapest, share of matched products', pct(winning.length, withMatch.length), PCT);
  sheet.addRow([]);

  section('Where a competitor is cheaper');
  kpi('Total gap on undercut products', sum(undercut, (r) => r.priceGap), MONEY);
  kpi('Average gap per undercut product', undercut.length ? Math.round(sum(undercut, (r) => r.priceGap) / undercut.length) : 0, MONEY);
  kpi('Largest single gap', undercut.length ? Math.max(...undercut.map((r) => r.priceGap)) : 0, MONEY);
  sheet.addRow([]);

  // ── Breakdowns. These are what turn a list into an analysis: the same
  // question asked per category and per brand, which is how buying decisions
  // are actually organised.
  const breakdown = (label, keyFn) => {
    section(label);
    const head = sheet.addRow(['', 'Products', 'Matched', 'Tata CLiQ cheapest', 'Undercut', 'Avg gap']);
    head.font = { bold: true, size: 10, color: { argb: `FF${MUTED}` } };
    const groups = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 20);
    for (const [name, list] of ordered) {
      const u = list.filter((r) => r.posture === 'undercut');
      const row = sheet.addRow([
        name,
        list.length,
        list.filter((r) => r.matchedCount > 0).length,
        list.filter((r) => r.posture === 'winning').length,
        u.length,
        u.length ? Math.round(sum(u, (r) => r.priceGap) / u.length) : null,
      ]);
      row.getCell(6).numFmt = MONEY;
    }
    sheet.addRow([]);
  };

  breakdown('By category', (r) => r.categoryLabel);
  breakdown('By gender', (r) => r.genderLabel);
  breakdown('By brand', (r) => r.brand || '—');

  section('How to read the Comparison sheet');
  for (const [swatch, text, bg, fg] of [
    ['CHEAPEST', 'Lowest of the three prices for that product', GREEN_BG, GREEN],
    ['MIDDLE', 'Neither cheapest nor dearest', AMBER_BG, AMBER],
    ['DEAREST', 'Highest of the three prices for that product', RED_BG, RED],
    ['No match found', 'No listing on that site was proven to be this product', null, null],
    ['Waiting for review', 'A close listing was found but not proven to be the same product. Its price is shown once a reviewer confirms it', null, null],
    ['Not fully checked', 'The site did not answer for every listing near this MRP. Compare the product again later', null, null],
    ['Size Charts', 'Each site\'s chart in inches, for proven matches only. Same: the values or ranges agree within 0.4". Slightly different: under 1" apart. Different: 1" or more apart. Not comparable: the sites measured in different ways', null, null],
    ['For Ajio', 'The chart to use for the Ajio listing when Ajio\'s own is not at hand: from the same product on Myntra, or from at least three Myntra listings of the same brand, gender, category and fit that agree. It is not what Ajio publishes, so it is never used to report a difference', null, null],
    ['Data Notes', 'Prices that are out of date, values that came from a file, and sites or files that disagree', null, null],
    ['Sizes', 'Sizes in stock on each site, then any listed but out of stock. Blank: no match. Not available: matched, but its size list could not be read', null, null],
  ]) {
    const r = sheet.addRow([swatch, text]);
    r.getCell(1).font = { bold: true, size: 10, color: { argb: `FF${fg ?? MUTED}` } };
    if (bg) r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bg}` } };
    r.getCell(2).font = { size: 10, color: { argb: `FF${MUTED}` } };
  }
  sheet.addRow([]);

  const note = sheet.addRow([
    'Each price is the one read when its product was last compared. Data Notes says where a price is out of date.',
  ]);
  note.font = { size: 9, italic: true, color: { argb: `FF${MUTED}` } };
  return sheet;
}

/**
 * Build the workbook. Returns a Buffer ready to stream.
 * Pure and synchronous apart from exceljs's own serialisation — every number
 * here comes from an already-saved comparison, so nothing touches the network.
 */
export async function buildWorkbook(rows, { filters = {}, sheets = null, complete = null } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PriceLens';
  wb.created = new Date();

  // `sheets` (an import): one comparison sheet per uploaded sheet, in the
  // input's own order, products Tata CLiQ could not serve included.
  // The summary counts products, not uploaded rows: repeats are left out.
  const listed = (sheets ? sheets.flatMap((s) => s.rows) : rows).filter((r) => !r.duplicateOf);
  const compared = listed.filter((r) => !r.unavailable);
  const meta = { generatedAt: new Date().toISOString(), unavailable: listed.filter((r) => r.unavailable && r.position === 'Not available').length,
    duplicates: sheets ? sheets.reduce((n, s) => n + s.rows.filter((r) => r.duplicateOf).length, 0) : 0 };

  writeSummarySheet(wb, compared, filters, meta);
  if (sheets) {
    const cols = comparisonColumns({ source: true });
    for (const s of sheets) writeComparisonSheet(wb, s.rows, /^summary$/i.test(s.name) ? `${s.name} (input)` : s.name, cols);
    const all = sheets.flatMap((s) => s.rows);
    writeDetailsSheet(wb, all);
    writeSizeChartSheet(wb, all);
    if (complete) writeCompletenessSheet(wb, complete);
    return wb.xlsx.writeBuffer();
  }
  const cols = comparisonColumns();
  // Two sheets only: the numbers, and the summary that frames them. An "Action
  // List" sheet used to repeat the undercut rows; it is a filter, not a
  // document — the Position column sorts to the same set in one click, and the
  // export dialog can select it outright.
  writeComparisonSheet(wb, rows, 'Comparison', cols);
  writeSizeChartSheet(wb, rows);

  return wb.xlsx.writeBuffer();
}

/** Filename that says what is inside without opening it. */
export function exportFilename(filters = {}) {
  const parts = ['pricelens'];
  if (filters.genders?.length === 1) parts.push(filters.genders[0]);
  if (filters.categories?.length === 1) parts.push(filters.categories[0]);
  if (filters.brands?.length === 1) parts.push(filters.brands[0].toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  if (filters.sizes?.length === 1) parts.push(filters.sizes[0].toLowerCase().replace(/[^a-z0-9]+/g, '-'));
  if (filters.position && filters.position !== 'all') parts.push(filters.position);
  parts.push(new Date().toISOString().slice(0, 10));
  return `${parts.join('-')}.xlsx`;
}
