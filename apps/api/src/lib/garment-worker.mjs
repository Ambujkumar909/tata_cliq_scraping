/**
 * Garment parse, off the main thread.
 *
 * The model's pre/post-processing (tensor building, mask upsampling) is heavy
 * JavaScript. On the server's event loop it competed with request handling and
 * candidate scoring: a parse measured 0.7 s standalone took 9–19 s in-process.
 * In its own thread it runs at standalone speed and never stalls a request.
 *
 * Message in:  { id, buf: ArrayBuffer (image bytes), region }
 * Message out: { id, v: ArrayBuffer (L2-normalised DINOv2 vector), lab, ph, pc, grid, ms } | { id, error }
 */
import { parentPort } from 'node:worker_threads';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline, RawImage, env } from '@huggingface/transformers';
import sharp from 'sharp';
import { rgb2lab } from './imagecolor.mjs';
import { photoPrint } from './photoprint.mjs';
import { colourGrid, cutFromBackdrop, middleColour, photoColours, toLab } from './photocolour.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
env.cacheDir = process.env.MODEL_DIR || resolve(__dirname, '..', '..', '.cache', 'models');
// Never download at request time — models come from `npm run models`.
env.allowRemoteModels = process.env.ALLOW_MODEL_DOWNLOAD === 'true';

export const MODELS = [
  ['image-segmentation', 'Xenova/segformer_b2_clothes', '28 MB'],
  ['image-feature-extraction', 'onnx-community/dinov2-small', '24 MB'],
];
// Working resolution of the parse. Its mask only crops the garment and samples
// its colour; the identity embedding is taken at 224 px anyway. On the 80
// hand-labelled products 384 and 256 auto-verified 29 dittos instead of 32.
const SEG_SIZE = Number(process.env.GARMENT_SEG_SIZE || 512);

// SegFormer (ATR label set) classes that ARE the product, per sampling region.
const CLASSES = {
  top: ['Upper-clothes', 'Dress', 'Scarf'],
  bottom: ['Pants', 'Skirt'],
  footwear: ['Left-shoe', 'Right-shoe'],
  bag: ['Bag'],
};
// Shoes and bags are mostly shot alone on a plain backdrop, where a clothes
// model often finds nothing. Their colours are read from the backdrop cut-out
// instead, unless a person is in the picture.
const OBJECTS = new Set(['footwear', 'bag']);
const PERSON = ['Face', 'Hair', 'Left-leg', 'Right-leg', 'Left-arm', 'Right-arm'];
const ANY_CLOTHING = ['Upper-clothes', 'Dress', 'Pants', 'Skirt', 'Scarf'];

// onnxruntime's idle threads busy-wait by default. This worker holds TWO
// sessions (garment parse + DINOv2), and during back-to-back parses each one's
// threads spin while the other runs: measured 9.2 s per parse spinning vs
// 2.2 s with spinning off, on a quiet 24-core machine. GARMENT_SPIN=1 restores
// the default. (A second worker is not an option: onnxruntime-node crashes
// when loaded in two threads.)
const THREADS = Number(process.env.GARMENT_THREADS) || 0; // 0 = onnxruntime's default (all cores)
const SESSION = {
  session_options: {
    ...(THREADS ? { intraOpNumThreads: THREADS, interOpNumThreads: 1 } : {}),
    ...(process.env.GARMENT_SPIN === '1' ? {} : { extra: { session: { intra_op: { allow_spinning: '0' }, inter_op: { allow_spinning: '0' } } } }),
  },
};

let models = null;
const loadModels = () =>
  (models ??= Promise.all(MODELS.map(([task, id]) => pipeline(task, id, { dtype: 'q8', ...SESSION }))).then((ms) => {
    ms[0].processor.image_processor.size = { height: SEG_SIZE, width: SEG_SIZE };
    return ms;
  }).catch((err) => { models = null; throw err; }));

async function garmentImage(buf, region, seg) {
  const { data, info } = await sharp(buf).resize({ height: SEG_SIZE, withoutEnlargement: true })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const parts = await seg(new RawImage(new Uint8ClampedArray(data), W, H, 3));
  const maskOf = (labels) => {
    const mask = new Uint8Array(W * H);
    let area = 0;
    for (const s of parts) {
      if (!labels.includes(s.label)) continue;
      const m = s.mask.data;
      for (let i = 0; i < mask.length; i++) if (m[i] > 127 && !mask[i]) { mask[i] = 1; area++; }
    }
    return { mask, area };
  };
  // The expected class first; when the garment type is unknown (a category the
  // taxonomy has never seen) or the expected class is absent, whatever
  // clothing the photo shows — on a fashion listing, the clothing IS the
  // product. Garment-less photos (flat-lay shoes, objects) still fall through.
  let { mask, area } = maskOf(CLASSES[region] || ANY_CLOTHING);
  if (area < W * H * 0.02 && !OBJECTS.has(region)) ({ mask, area } = maskOf(ANY_CLOTHING));
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  if (area) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  let out, lab = null, grid = null;
  if (OBJECTS.has(region)) {
    const px = toLab(data, W * H), labelled = area >= W * H * 0.02 ? mask : null;
    const cut = maskOf(PERSON).area > W * H * 0.015 ? null : cutFromBackdrop(px, W, H)?.mask;
    const product = cut ?? labelled;
    if (product) lab = middleColour(px, product);
    // Alone on a plain backdrop, the whole product is there to compare: a label
    // that caught half of it on one site only makes one shoe look like two.
    if (cut) area = 0;
    grid = colourGrid(px, W, H, product);
  }
  if (area < W * H * 0.02) {
    // Nothing parsed as garment (flat-lay shoes, close-ups, objects): use the
    // photo with its studio border trimmed rather than guessing a region.
    out = await sharp(buf).trim({ threshold: 20 }).removeAlpha()
      .resize(224, 224, { fit: 'contain', background: '#808080' }).raw().toBuffer();
  } else {
    // The garment's own colour: per-channel median of its CIELAB pixels, read
    // from the parse mask so backdrop and skin never enter it; the median keeps
    // a logo or stripe from dragging it. Shape (DINOv2) is near colour-blind,
    // so this is what tells a royal-blue polo from the same polo in navy.
    const L = [], A = [], B = [];
    for (let i = 0; i < mask.length; i += 3) {
      if (!mask[i]) continue;
      const [l, a, b] = rgb2lab(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
      L.push(l); A.push(a); B.push(b);
    }
    const med = (v) => v.sort((x, y) => x - y)[v.length >> 1];
    lab ??= [med(L), med(A), med(B)];
    const px = Buffer.from(data);
    for (let i = 0; i < mask.length; i++) if (!mask[i]) px[i * 3] = px[i * 3 + 1] = px[i * 3 + 2] = 128;
    out = await sharp(px, { raw: { width: W, height: H, channels: 3 } })
      .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
      .resize(224, 224, { fit: 'contain', background: '#808080' }).raw().toBuffer();
  }
  return { img: new RawImage(new Uint8ClampedArray(out), 224, 224, 3), lab, grid };
}

async function parse({ buf, region }) {
  const t = Date.now();
  const [seg, dino] = await loadModels();
  const ph = await photoPrint(Buffer.from(buf)).catch(() => null);
  const pc = OBJECTS.has(region) ? await photoColours(Buffer.from(buf)).catch(() => null) : null;
  const { img, lab, grid } = await garmentImage(Buffer.from(buf), region, seg);
  const out = await dino(img);
  const v = Float32Array.from(out.data.subarray(0, out.dims[2]));
  let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return { v, lab, ph, pc, grid, ms: Date.now() - t };
}

// One parse at a time per worker; parallelism comes from running several
// worker PROCESSES (garmentsim.mjs), each with its share of the cores.
// Runs as a worker thread (parentPort) or as a forked child process (IPC).
const port = parentPort ?? (process.send ? process : null);
const reply = (msg) => (parentPort ? parentPort.postMessage(msg, msg.v ? [msg.v] : []) : process.send(msg));
let queue = Promise.resolve();
port?.on('message', (msg) => {
  queue = queue.then(async () => {
    try {
      const { v, lab, ph, pc, grid, ms } = await parse(msg);
      reply({ id: msg.id, v: v.buffer, lab, ph, pc, grid, ms });
    } catch (err) {
      reply({ id: msg.id, error: err.message });
    }
  });
});
