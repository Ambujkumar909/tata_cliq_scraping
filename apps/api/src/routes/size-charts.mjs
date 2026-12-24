/**
 * Size charts: read a saved comparison's chart fast, and bring in the charts
 * Ajio prints on pages the engine does not read.
 *
 * Nothing here asks a shop for anything. A person opens the product page in
 * their own browser, copies the chart and pastes it; the paste is read, shown
 * back, and saved only once they confirm it.
 */
import { store } from '../store.mjs';
import { inScope } from '../auth/scope.mjs';
import { currentUser } from '../auth/context.mjs';
import { readPastedChart } from '../matching/chart-paste.mjs';
import { chartKeyOf, getChartById, listCharts, listingOf, missingCharts, pastedChartFor, publicChart, removeChart, saveChart, sizeChartOf } from '../matching/chart-store.mjs';
import { ajioChartOf, chartIsMissing } from '../matching/brand-charts.mjs';
import { withSupplied } from '../matching/supplied.mjs';
import { listingKey } from '../matching/verdicts.mjs';

const oneOf = (v, xs) => (xs.includes(v) ? v : null);
const visible = () => [...store.comparisons.values()].filter((c) => c?.anchor?.id && inScope(c.anchor));
const pasteOf = (body = {}) => ({ text: body.text, html: body.html, unit: oneOf(body.unit, ['inch', 'cm']), basis: oneOf(body.basis, ['garment', 'body']) });
/** A chart is in a user's view when its brand and category would be. */
const chartInScope = (c) => inScope({ brand: c.brand, garment: c.category, title: '' });

export default async function sizeChartRoutes(fastify) {
  /** The size chart of a saved comparison. Never starts a comparison. */
  fastify.get('/products/:id/size-chart', async (req, reply) => {
    const product = await store.resolve(req.params.id);
    const cmp = store.getComparison(req.params.id);
    if (!product && !cmp) return reply.code(404).send({ error: 'product_not_found', message: 'That product is not in PriceLens yet.' });
    if (!cmp) return { status: 'not_compared', matchedAt: null, sizeChart: null, ajioChart: null };
    const saved = withSupplied(cmp), sizeChart = sizeChartOf(saved), ajioChart = ajioChartOf(saved);
    return { status: sizeChart || ajioChart?.sizes.length ? 'ready' : 'no_chart', matchedAt: cmp.matchedAt ?? null, sizeChart, ajioChart };
  });

  /** The charts to paste next, the one that completes the most products first. */
  fastify.get('/size-charts/missing', async (req) =>
    missingCharts(visible(), { stillMissing: chartIsMissing, platform: 'ajio', limit: Math.min(500, Math.max(1, Number(req.query.limit) || 50)) }));

  fastify.get('/size-charts', async () => {
    const items = listCharts('ajio').filter(chartInScope);
    return { total: items.length, items };
  });

  /** Read a paste and show what was understood. Saves nothing. */
  fastify.post('/size-charts/preview', async (req) => {
    const { guide, ...read } = readPastedChart(pasteOf(req.body));
    return read;
  });

  fastify.post('/size-charts', async (req, reply) => {
    const body = req.body || {};
    const where = listingOf(body.url);
    if (!where) return reply.code(400).send({ error: 'bad_listing_url', message: 'Paste the address of the Ajio product page the chart is on.' });
    if (body.confirmed !== true) return reply.code(400).send({ error: 'not_confirmed', message: 'Check the chart and confirm it before saving.' });
    // Read again here: what is saved is what this code understood, not what a client sent back.
    const read = readPastedChart(pasteOf(body));
    if (!read.savable) {
      const { guide, ...shown } = read;
      return reply.code(422).send({ error: 'chart_not_readable', message: read.errors[0] ?? 'Say which unit the chart uses, and whether it measures the garment or the body.', ...shown });
    }

    const mine = visible();
    const cmp = mine.find((c) => c.competitors?.ajio?.product && listingKey('ajio', c.competitors.ajio.product) === where.listing);
    let about = cmp ? chartKeyOf(cmp.competitors.ajio.product, cmp.anchor) : null;
    if (!about && body.brand && body.category) {
      about = chartKeyOf({ brand: String(body.brand).slice(0, 80), title: `${String(body.category).slice(0, 40)} ${String(body.fit ?? '').slice(0, 20)}`, gender: oneOf(body.gender, ['men', 'women', 'boys', 'girls', 'unisex', 'kids']) });
    }
    if (!about) {
      return reply.code(422).send({ error: 'unknown_listing', message: 'PriceLens has not matched that listing yet. Add its brand, gender and category.' });
    }
    if (!chartInScope(about)) return reply.code(404).send({ error: 'listing_not_found', message: 'That listing is outside your access.' });

    const chart = await saveChart(where, about, read, currentUser()?.name ?? null);
    const appliesTo = mine.filter((c) => pastedChartFor('ajio', c.competitors?.ajio?.product, c.anchor)?.source?.id === chart.id).length;
    return reply.code(201).send({ chart, appliesTo, conflict: chart.conflict });
  });

  fastify.delete('/size-charts/:id', async (req, reply) => {
    const chart = getChartById(req.params.id);
    if (!chart || !chartInScope(publicChart(chart))) return reply.code(404).send({ error: 'chart_not_found', message: 'That size chart is no longer here.' });
    await removeChart(chart.id);
    return { ok: true };
  });
}
