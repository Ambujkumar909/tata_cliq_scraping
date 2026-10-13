// The same photo on two sites sits on differently padded canvases; the
// fingerprint trims the border first, so it reads the same. A different photo
// does not. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { photoPrint, printDistance } from '../src/lib/photoprint.mjs';
import { PHOTO_EXACT, PHOTO_CLOSE } from '../src/lib/garmentsim.mjs';

// A textured "photo" (smooth light and shade, like a real one), on a white canvas.
async function shot({ fx = 23, fy = 37, pad = 0 } = {}) {
  const w = 300, h = 400, px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    px[i] = 100 + 70 * Math.sin(x / fx + y / fy); // never near-white: the border trim must not eat the photo
    px[i + 1] = 100 + 70 * Math.cos(x / 31 - y / fx);
    px[i + 2] = 100 + 60 * Math.sin((x + y) / fy);
  }
  return sharp(px, { raw: { width: w, height: h, channels: 3 } })
    .extend({ top: pad, bottom: pad, left: Math.round(pad / 2), right: Math.round(pad / 2), background: '#ffffff' })
    .jpeg({ quality: 85 }).toBuffer();
}

test('the same photo on another canvas and size is the same fingerprint', async () => {
  const a = await photoPrint(await shot());
  const b = await photoPrint(await sharp(await shot({ pad: 90 })).resize(600).jpeg({ quality: 70 }).toBuffer());
  assert.equal(a.length, 256);
  // re-padded, resized and recompressed, as a second marketplace would serve it
  assert.ok(printDistance(a, b) <= PHOTO_CLOSE, `padded + resized copy: ${printDistance(a, b)} of 256`);
  assert.ok(PHOTO_EXACT < PHOTO_CLOSE, "one photo alone must be nearer than two together");
});

test('a different photo is not', async () => {
  const a = await photoPrint(await shot());
  const c = await photoPrint(await shot({ fx: 41, fy: 17 }));
  assert.ok(printDistance(a, c) > PHOTO_CLOSE, `different photo: ${printDistance(a, c)} of 256`);
  assert.equal(printDistance(a, null), null, 'a photo with no fingerprint proves nothing');
});
