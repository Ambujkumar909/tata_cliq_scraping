/**
 * Bulk import routes — upload a sheet of CLIQ links, compare every one.
 *
 * The upload is taken as a raw body rather than multipart: the payload is a
 * single file, the browser can send it with one fetch, and it avoids a
 * dependency whose only job would be to unwrap one part.
 */
import { parseSheet } from '../import/parse.mjs';
import { importJobs } from '../import/jobs.mjs';
import { buildTemplate } from '../import/template.mjs';
import { store } from '../store.mjs';
import { buildWorkbook } from '../export/workbook.mjs';
import { buildCatalogue } from '../export/catalogue.mjs';
import { toExportRow, unavailableRow } from '../export/rows.mjs';
import { completeness, fieldsOf } from '../export/fields.mjs';
import { config } from '../config.mjs';

export default async function importRoutes(fastify) {
  /**
   * A blank sheet in the shape we accept, with worked examples.
   *
   * Registered before `/import/:id` so the static path wins the route match,
   * and generated on demand so it can never describe limits the API no longer
   * enforces.
   */
  fastify.get('/import/template.xlsx', async (_req, reply) => {
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', 'attachment; filename="pricelens-import-template.xlsx"')
      .send(await buildTemplate());
  });

  /**
   * Upload a spreadsheet. Parses immediately (fast, no network) and starts the
   * comparison run in the background, returning a job id to poll.
   *
   * `?dryRun=true` parses and reports what was found without asking any shop: the
   * way to let someone confirm a 5,000-row sheet was read correctly
   * before committing to hours of work.
   */
  fastify.post('/import', async (req, reply) => {
    const body = req.body;
    if (!body || !body.length) {
      return reply.code(400).send({ error: 'empty_upload', message: 'No file received.' });
    }
    const filename = String(req.query.filename || 'upload.xlsx');
    if (!/\.(xlsx|xlsm|csv)$/i.test(filename)) {
      return reply.code(400).send({
        error: 'unsupported_format',
        message: 'Upload an .xlsx, .xlsm or .csv file.',
      });
    }

    let parsed;
    try {
      parsed = await parseSheet(body, filename);
    } catch (err) {
      req.log.warn({ err }, 'import file could not be read');
      return reply.code(400).send({
        error: 'unreadable_file',
        message: 'That file could not be read. Save it again as .xlsx or .csv and upload it once more.',
      });
    }

    if (!parsed.total) {
      return reply.code(400).send({
        error: 'no_links_found',
        message:
          `No Tata CLiQ product links were found in ${parsed.rowsScanned} rows. ` +
          'Each product needs its Tata CLiQ link, or its ID, like MP000000024358256.',
        rowsScanned: parsed.rowsScanned,
      });
    }
    if (parsed.total > config.importMaxRows) {
      return reply.code(413).send({
        error: 'too_many_rows',
        message: `That file has ${parsed.total.toLocaleString('en-IN')} products. The limit is ${config.importMaxRows.toLocaleString('en-IN')}.`,
      });
    }

    if (req.query.dryRun === 'true') {
      const { items, ...summary } = parsed;
      return { dryRun: true, ...summary, sample: items.slice(0, 10) };
    }

    const job = importJobs.create({ filename, parsed, fresh: req.query.fresh === '1' });
    importJobs.start(job.id);
    return reply.code(202).send(jobView(job, { items: false }));
  });

  // Every import job, newest first.
  fastify.get('/import', async (req) => importJobs.list({ limit: Math.min(100, Number(req.query.limit) || 20) }));

  /**
   * Job progress. Rows are paginated because a finished 10k job is far too
   * large to hand back on every poll — the progress counters live on the job
   * itself, so a polling UI never needs the rows at all.
   */
  fastify.get('/import/:id', async (req, reply) => {
    const job = importJobs.get(req.params.id);
    if (!job) return reply.code(404).send({ error: 'job_not_found', message: 'That import is no longer here.' });

    const includeItems = req.query.items === 'true';
    if (!includeItems) return jobView(job, { items: false });

    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const filter = String(req.query.filter || 'all');
    const rows = job.items.filter((i) =>
      filter === 'all' ? true
      : filter === 'failed' ? i.status === 'error'
      : filter === 'unmatched' ? i.status === 'no_match'
      : filter === 'matched' ? i.status === 'matched'
      : filter === 'review' ? i.status === 'review'
      : filter === 'not_checked' ? i.status === 'not_checked'
      : filter === 'disagreed' ? i.agreement === 'disagreed'
      : true,
    );
    return {
      ...jobView(job, { items: false }),
      rows: {
        total: rows.length,
        page,
        pageSize,
        totalPages: Math.ceil(rows.length / pageSize) || 1,
        items: rows.slice((page - 1) * pageSize, page * pageSize),
      },
    };
  });

  fastify.post('/import/:id/cancel', async (req, reply) => {
    const job = importJobs.cancel(req.params.id);
    if (!job) return reply.code(404).send({ error: 'job_not_found', message: 'That import is no longer here.' });
    return jobView(job, { items: false });
  });

  fastify.post('/import/:id/resume', async (req, reply) => {
    const job = importJobs.resume(req.params.id);
    if (!job) return reply.code(404).send({ error: 'job_not_found', message: 'That import is no longer here.' });
    return jobView(job, { items: false });
  });

  /**
   * The finished sheet: every comparison this job produced, as the same
   * workbook the rest of the app exports.
   *
   * Rows are derived from the saved comparisons rather than stored on the job,
   * so the export reflects the current taxonomy and recommendation logic — the
   * comparison is the durable artefact, the spreadsheet is a rendering of it.
   *
   * One output sheet per uploaded sheet, one output row per uploaded row, in
   * the upload's own order, so the export reads against the input line by
   * line. A listing uploaded more than once is answered on every row, the
   * repeats marked as duplicates of the first. A product Tata CLiQ could not
   * serve keeps its row, marked not available, rather than vanishing.
   */
  fastify.get('/import/:id/export.xlsx', async (req, reply) => {
    const job = importJobs.get(req.params.id);
    if (!job) return reply.code(404).send({ error: 'job_not_found', message: 'That import is no longer here.' });

    const bySheet = new Map();
    for (const item of job.items) {
      const compared = ['matched', 'review', 'no_match', 'not_checked'].includes(item.status);
      const cmp = compared ? store.getComparison(item.id) : null;
      // Compared, saved, but outside this user's brands/categories: the row
      // stays (one row per uploaded row) and says so, with no data.
      const hidden = compared && !cmp && store.comparisons.has(item.id);
      // Every uploaded row is answered, also one with nothing to show yet.
      const why = item.status === 'error' ? undefined : hidden ? 'Outside your access' : compared ? 'Result no longer saved, run it again' : 'Not checked yet';
      const flat = cmp && toExportRow(cmp);
      const row = { ...(cmp ? { ...flat, fields: fieldsOf(cmp, flat) } : unavailableRow(hidden ? { id: item.id } : item, why)), id: item.id };
      // Each uploaded row goes back to its own sheet. Jobs saved before rows
      // carried their sheet hold bare row numbers: those are the item's sheet.
      const refs = (item.sourceRows?.length ? item.sourceRows : [item.row]).map((s) => (typeof s === 'object' ? s : { sheet: item.sheet, row: s }));
      const [first, ...repeats] = refs;
      const put = (sheet, r) => { if (!bySheet.has(sheet)) bySheet.set(sheet, []); bySheet.get(sheet).push(r); };
      put(first.sheet, { ...row, sourceRow: first.row });
      for (const r of repeats) put(r.sheet, { ...row, sourceRow: r.row, duplicateOf: first.row, duplicateOfSheet: r.sheet === first.sheet ? null : first.sheet });
    }
    const sheets = [...bySheet].map(([name, rows]) => ({ name: name || 'Comparison', rows: rows.sort((a, b) => a.sourceRow - b.sourceRow) }));
    if (!sheets.some((s) => s.rows.some((r) => !r.unavailable))) {
      return reply.code(409).send({
        error: 'nothing_to_export',
        message: 'This import has no results yet.',
      });
    }

    // A configured catalogue template: one product per uploaded product (a repeat
    // would list the same SKUs twice), written in the template's own format.
    // `?format=pricelens` asks for the PriceLens workbook even when a template is set.
    const buffer = config.exportTemplate && req.query.format !== 'pricelens'
      ? await buildCatalogue(sheets.flatMap((s) => s.rows).filter((r) => !r.duplicateOf), {
        template: config.exportTemplate,
        anchorOf: (id) => store.getComparison(id)?.anchor ?? null,
      })
      : await buildWorkbook([], {
        sheets,
        filters: { q: `Imported from ${job.filename}` },
        complete: completeness(job.items.map((i) => store.getComparison(i.id))),
      });
    const safe = job.filename.replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="pricelens-${safe || 'import'}.xlsx"`)
      .send(buffer);
  });
}

/** Job without its (potentially huge) item array, plus derived progress. */
function jobView(job, { items = false } = {}) {
  const { items: rows, ...rest } = job;
  const pct = job.total ? Math.round((job.done / job.total) * 100) : 0;
  // Throughput measured from this run, used for the "about N min left" line.
  const elapsedMs = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : 0;
  const perItem = job.done > 0 ? elapsedMs / job.done : null;
  const remaining = job.total - job.done;
  return {
    ...rest,
    percent: pct,
    remaining,
    etaSeconds:
      perItem && remaining > 0 && job.status === 'running'
        ? Math.round((perItem * remaining) / 1000)
        : null,
    ...(items ? { items: rows } : {}),
  };
}
