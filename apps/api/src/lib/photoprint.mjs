/**
 * A 256-bit fingerprint of a PHOTO itself (not the garment in it): borders
 * trimmed, so the same shot on two sites' differently padded canvases reads the
 * same. Measured on 389 eye-labelled pairs: an identical photo sits at 0-16 of
 * 256, the closest photo of a different product at 19.
 *
 * Its own module so the parse worker and the main process share one definition
 * without the main process loading the model runtime.
 */
import sharp from 'sharp';

export async function photoPrint(buf) {
  const trimmed = await sharp(buf).trim({ threshold: 12 }).toBuffer().catch(() => buf);
  const { data } = await sharp(trimmed).resize(17, 16, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) bits += data[y * 17 + x] > data[y * 17 + x + 1] ? 1 : 0;
  return bits;
}

export function printDistance(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}
