/**
 * Files of Ajio data from a brand or a data supplier.
 *
 * Sending a file only reads it: the answer lists what was understood, every
 * rejected row with its reason, and every value it would change. Saving takes
 * a second call with `confirm=true`. A saved file can be taken back.
 */
import { store } from '../store.mjs';
import { inScope, scoped } from '../auth/scope.mjs';
import { currentUser } from '../auth/context.mjs';
import { can } from '../auth/policy.mjs';
import { config } from '../config.mjs';
import { detectGarment } from '../lib/normalize.mjs';
import { KINDS, readSuppliedFile } from '../import/supplied-read.mjs';
import { buildSuppliedTemplate } from '../import/supplied-template.mjs';
import { changesFrom, getFile, listFiles, removeFile, saveSupplied } from '../matching/supplied.mjs';
import { brandChartOf, chartKeyOf, chartsDiffer, removeChartsOfFile, saveCharts } from '../matching/chart-store.mjs';
import { listingKey } from '../matching/verdicts.mjs';
import { suggestDitto } from '../matching/registry.mjs';
import { isProven } from '../matching/proof.mjs';

const LIST = 200; // rows of each list sent back; the counts are always complete

/** Ajio listing -> the visible saved products matched to it. */
function productsByListing() {
  const map = new Map();
  for (const cmp of store.visibleComparisons()) {
    const p = cmp.competitors?.ajio?.product;
    if (!p) continue;
    const k = listingKey('ajio', p);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(cmp);
  }
  return map;
}

const mineToManage = (f) => can(currentUser(), 'import:all') || !f.by?.id || f.by.id === currentUser()?.id;

export default async function dataFileRoutes(fastify) {
  fastify.get('/data-files/template.xlsx', async (req, reply) => {
    const kind = KINDS.includes(req.query.kind) ? req.query.kind : 'brand';
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${kind === 'brand' ? 'brand-product-form' : 'supplier-data-template'}.xlsx"`)
      .send(await buildSuppliedTemplate(kind));
  });

  fastify.get('/data-files', async () => {
    const items = listFiles().filter(mineToManage).map(({ by, ...f }) => ({ ...f, addedBy: by?.name ?? null }));
    return { total: items.length, items };
  });

  /** Products where two sources give different values, for a person to decide. */
  fastify.get('/data-files/conflicts', async () => {
    const items = store.visibleComparisons().filter((c) => c.competitors?.ajio?.conflicts?.length)
      .map((c) => ({ id: c.anchor.id, brand: c.anchor.brand ?? null, title: c.anchor.title ?? null, url: c.competitors.ajio.product.url ?? null, conflicts: c.competitors.ajio.conflicts }));
    return { total: items.length, items: items.slice(0, LIST) };
  });

  fastify.post('/data-files', async (req, reply) => {
    const refuse = (error, message, code = 400) => reply.code(code).send({ error, message });
    const { kind } = req.query;
    const filename = String(req.query.filename || '').slice(0, 200);
    if (!req.body?.length) return refuse('empty_upload', 'No file received.');
    if (!KINDS.includes(kind)) return refuse('bad_kind', 'Say whether the file is from a brand or a data supplier.');
    if (!/\.(xlsx|xlsm|csv)$/i.test(filename)) return refuse('unsupported_format', 'Upload an .xlsx, .xlsm or .csv file.');
    const source = String(req.query.source || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (kind === 'supplier' && !source) return refuse('source_missing', 'Add the supplier\'s name. It is shown beside every value from this file.');

    let read;
    try {
      read = await readSuppliedFile(req.body, filename, kind);
    } catch (err) {
      req.log.warn({ err }, 'data file could not be read');
      return refuse('unreadable_file', 'That file could not be read. Save it again as .xlsx or .csv and upload it once more.');
    }
    if (read.error) return refuse(read.error, read.message);
    if (read.rowsRead > config.importMaxRows) return refuse('too_many_rows', `That file has ${read.rowsRead} rows; the limit is ${config.importMaxRows}.`, 413);

    const products = productsByListing();
    let rows = [];
    for (const r of read.accepted) {
      const cmps = products.get(r.listing) ?? [];
      const allowed = !scoped() || cmps.length || (r.brand && inScope({ brand: r.brand, garment: detectGarment(r.about?.category ?? ''), title: '' }));
      const sold = cmps.find((c) => c.competitors.ajio.product.brand)?.competitors.ajio.product.brand;
      if (!allowed) read.rejected.push({ row: r.row, listing: r.listing, reason: 'This product is outside your access.' });
      else rows.push({ ...r, source: kind === 'brand' ? `${r.brand} (brand file)` : source, cmps, sold });
    }
    // The chart is filed under what the listing is; the form's words fill in what the listing does not say.
    const charts = [];
    for (const r of rows.filter((x) => x.chart)) {
      const cmp = r.cmps.find((c) => isProven(c.competitors.ajio));
      const about = (cmp && chartKeyOf(cmp.competitors.ajio.product, cmp.anchor))
        || chartKeyOf({ brand: r.about.brand, title: `${r.about.category} ${r.about.fit ?? ''}`, gender: r.about.gender });
      if (about) charts.push({ where: r, about, read: r.chart, row: r.row });
      else read.rejected.push({ row: r.row, listing: r.listing, reason: `The category "${r.about.category}" is not one PriceLens knows, so the size chart cannot be filed.` });
    }
    const noChart = new Set(rows.filter((r) => r.chart && !charts.some((c) => c.where === r)));
    rows = rows.filter((r) => !noChart.has(r));

    const bySource = Map.groupBy ? Map.groupBy(rows, (r) => r.source) : rows.reduce((m, r) => m.set(r.source, [...(m.get(r.source) ?? []), r]), new Map());
    const changes = [...bySource].flatMap(([s, rs]) => changesFrom(s, rs));
    for (const c of charts) {
      const before = brandChartOf(c.where.listing);
      if (before && chartsDiffer(before.guide, c.read.guide)) changes.push({ row: c.row, listing: c.where.listing, field: 'Size chart', from: `Saved ${before.at.slice(0, 10)}`, to: 'A different chart' });
    }
    changes.sort((a, b) => a.row - b.row);
    read.rejected.sort((a, b) => a.row - b.row);
    const links = rows.filter((r) => r.cliqId && !r.cmps.some((c) => c.anchor.id === r.cliqId && isProven(c.competitors.ajio)));

    const counts = { rowsRead: read.rowsRead, accepted: rows.length, rejected: read.rejected.length, repeated: read.repeated, changed: changes.length, charts: charts.length,
      shownNow: rows.filter((r) => r.cmps.some((c) => isProven(c.competitors.ajio))).length, linksToCheck: links.length };
    const view = { kind, source: kind === 'supplier' ? source : 'Brand file', filename, sheet: read.sheet, columns: read.columns, ignoredColumns: read.ignoredColumns, ...counts,
      rejectedRows: read.rejected.slice(0, LIST), changes: changes.slice(0, LIST), warnings: read.warnings.slice(0, LIST) };
    if (req.query.confirm !== 'true') return { saved: false, ...view };
    if (!rows.length) return reply.code(422).send({ error: 'nothing_to_save', message: 'No row in this file can be saved. The reasons are listed.', ...view });

    const by = currentUser() ? { id: currentUser().id, name: currentUser().name } : null;
    const file = await saveSupplied({ kind, source: view.source, filename, by, counts }, rows);
    if (charts.length) await saveCharts(charts, { via: 'brand_file', addedBy: by?.name ?? null, fileId: file.id });
    // A link someone gives is looked at, and has to pass the same proof as any other listing.
    for (const r of links) await suggestDitto(r.cliqId, 'ajio', r.url, store.getComparison(r.cliqId)?.anchor?.image ?? null);
    return reply.code(201).send({ saved: true, id: file.id, ...view, recheck: links.map((r) => r.cliqId).slice(0, LIST) });
  });

  fastify.delete('/data-files/:id', async (req, reply) => {
    const f = getFile(req.params.id);
    if (!f || !mineToManage(f)) return reply.code(404).send({ error: 'file_not_found', message: 'That file is no longer here.' });
    const charts = await removeChartsOfFile(f.id);
    await removeFile(f.id);
    return { ok: true, chartsRemoved: charts };
  });
}
