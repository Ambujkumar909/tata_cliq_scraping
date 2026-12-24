/**
 * Saved state that survives a power cut. Writing a temporary file and renaming
 * it is not enough: the system can commit the rename before the data, and the
 * file is then empty. So the data is flushed to disk before the rename, and a
 * file that still cannot be read is moved aside on start, so the next save
 * never writes over what could be recovered by hand.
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
