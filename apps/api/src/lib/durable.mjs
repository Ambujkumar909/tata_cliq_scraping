/**
 * Saved state that survives a power cut. tmp + rename alone does not: on
 * 2026-10-14 the PC went down mid-run and Windows had committed the rename
 * before the data, leaving comparison-cache.json and registry.json as files
 * of zero bytes. So the data is flushed to disk before the rename makes it
 * the file, and a file that still cannot be read is moved aside on boot, so
 * the next save never writes over what could be recovered by hand.
 */
import { open, rename } from 'node:fs/promises';
import { renameSync } from 'node:fs';

export async function writeDurable(file, text) {
  const tmp = `${file}.tmp`;
  const fh = await open(tmp, 'w');
  try {
    await fh.writeFile(text, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await rename(tmp, file);
}

/** Moves an unreadable file aside; returns where it went (null if it could not). */
export function keepAside(file) {
  const to = `${file}.unreadable-${Date.now()}`;
  try { renameSync(file, to); return to; } catch { return null; }
}
