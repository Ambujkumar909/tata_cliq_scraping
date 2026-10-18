/**
 * Where identity data lives (beside the other stores under CACHE_DIR), and one
 * durable JSON collection type for users and sessions: writes are flushed to
 * disk before they replace the file, and serialised so two never interleave.
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDurable, keepAside } from '../lib/durable.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
export const authDir = () => process.env.CACHE_DIR || ROOT;

export function collection(name) {
  const file = resolve(authDir(), name);
  const rows = new Map();
  try {
    if (existsSync(file)) for (const r of JSON.parse(readFileSync(file, 'utf8'))) rows.set(r.id, r);
  } catch (err) {
    console.warn(`[auth] could not read ${file}`, err.message, '| kept at', keepAside(file));
  }
  let writing = Promise.resolve();
  const flush = () => (writing = writing.then(() => {
    mkdirSync(dirname(file), { recursive: true });
    return writeDurable(file, JSON.stringify([...rows.values()], null, 1));
  }));
  return { rows, flush, file };
}
