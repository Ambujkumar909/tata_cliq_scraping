/** What PriceLens does by itself: each job's state, last and next run, and the latest runs. */
import { automationView } from '../auto/automation.mjs';

export default async function automationRoutes(fastify) {
  fastify.get('/automation', async () => automationView());
}
