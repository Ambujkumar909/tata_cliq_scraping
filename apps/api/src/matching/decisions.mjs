/**
 * What a person decided about data that disagreed or was missing:
 *
 *   use|<Ajio listing>|<field>   which source to use for that field
 *   chart|<group>                no size chart is needed for that group
 *
 * One JSON file under CACHE_DIR, like the reviewer verdicts: it never expires.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDurable, keepAside } from '../lib/durable.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIR = process.env.CACHE_DIR || resolve(__dirname, '..', '..', 'data');
const FILE = resolve(DIR, 'review-decisions.json');
const made = new Map(); // key -> { answer, by, at }
try {
  if (existsSync(FILE)) for (const [k, v] of Object.entries(JSON.parse(readFileSync(FILE, 'utf8')))) made.set(k, v);
} catch (err) {
  console.warn('[decisions] could not read', FILE, err.message, '| kept at', keepAside(FILE));
}

let writing = Promise.resolve();
export const decisionOn = (key) => made.get(key) ?? null;
export async function decide(key, answer, by = null) {
  const before = made.get(key);
  made.set(key, { answer, by, at: new Date().toISOString() });
  const run = writing.then(async () => { mkdirSync(DIR, { recursive: true }); await writeDurable(FILE, JSON.stringify(Object.fromEntries(made), null, 1)); });
  writing = run.catch(() => {});
  try { await run; } catch (err) { if (before) made.set(key, before); else made.delete(key); throw err; }
}
