/**
 * Where the colours are in a photo, for products the clothes model cannot cut
 * out: shoes and bags.
 *
 * One average colour cannot tell two colourways of a shoe apart when only the
 * swoosh or the heel tab differs. So a photo is read as a grid of colours laid
 * over the product, and two photos are compared cell by cell: a colour one of
 * them has and the other lacks shows up wherever it sits.
 */
import sharp from 'sharp';
import { rgb2lab } from './imagecolor.mjs';

export const GRID = 24;
// Two colours this far apart are two colours. A photo re-saved by another shop
// moves a cell by 3 or less.
export const CELL_DE = Number(process.env.CELL_DE || 10);
const TINT_DE = 5;
const BACKDROP_DE = 5;
const PLAIN_BORDER = 0.8; // of the frame's edge that must be backdrop, for the backdrop to count as plain

const apart = (a, i, b, j) => Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]);
const median = (v) => (v.length ? v.sort((x, y) => x - y)[v.length >> 1] : null);

/** Pixels (RGB) as CIELAB. */
export function toLab(data, count) {
  const lab = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) { const [l, a, b] = rgb2lab(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]); lab[i * 3] = l; lab[i * 3 + 1] = a; lab[i * 3 + 2] = b; }
  return lab;
}

/**
 * The product on a plain studio backdrop: every pixel the backdrop cannot reach
 * from the frame's edge. null when the edge is not one plain colour, or what is
 * left is too little or too much to be a product.
 */
export function cutFromBackdrop(lab, W, H) {
  const edge = [];
  for (let x = 0; x < W; x++) edge.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y++) edge.push(y * W, y * W + W - 1);
  const back = [0, 1, 2].map((c) => median(edge.map((i) => lab[i * 3 + c])));
  const isBack = (i) => apart(lab, i * 3, back, 0) <= BACKDROP_DE;
  const seeds = edge.filter(isBack);
  if (seeds.length < edge.length * PLAIN_BORDER) return null;
  const mask = new Uint8Array(W * H).fill(1);
  const stack = new Int32Array(W * H);
  let n = 0, area = W * H;
  const reach = (i) => { if (mask[i] && isBack(i)) { mask[i] = 0; area--; stack[n++] = i; } };
  seeds.forEach(reach);
  while (n) {
    const i = stack[--n], x = i % W;
    if (x) reach(i - 1);
    if (x < W - 1) reach(i + 1);
    if (i >= W) reach(i - W);
    if (i < (H - 1) * W) reach(i + W);
  }
  return area > W * H * 0.03 && area < W * H * 0.9 ? { mask, area } : null;
}

/** The middle colour of the masked pixels. */
export function middleColour(lab, mask) {
  const c = [[], [], []];
  for (let i = 0; i < mask.length; i += 3) if (mask[i]) for (let k = 0; k < 3; k++) c[k].push(lab[i * 3 + k]);
  return c[0].length ? c.map(median) : null;
}

/** GRID x GRID mean colours over the product's own box, 4 bytes a cell (L, a, b, how much of it is product), as text. */
export function colourGrid(lab, W, H, mask = null) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  if (mask) { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } } else { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  if (x1 < x0) return null;
  const sum = new Float64Array(GRID * GRID * 5), w = x1 - x0 + 1, h = y1 - y0 + 1;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const c = (Math.min(GRID - 1, Math.floor(((y - y0) * GRID) / h)) * GRID + Math.min(GRID - 1, Math.floor(((x - x0) * GRID) / w))) * 5, i = y * W + x;
    sum[c + 4]++;
    if (mask && !mask[i]) continue;
    sum[c] += lab[i * 3]; sum[c + 1] += lab[i * 3 + 1]; sum[c + 2] += lab[i * 3 + 2]; sum[c + 3]++;
  }
  const out = Buffer.alloc(GRID * GRID * 4);
  for (let c = 0; c < GRID * GRID; c++) {
    const n = sum[c * 5 + 3];
    if (!n) continue;
    out[c * 4] = Math.round(sum[c * 5] / n);
    out[c * 4 + 1] = Math.max(0, Math.min(255, Math.round(sum[c * 5 + 1] / n) + 128));
    out[c * 4 + 2] = Math.max(0, Math.min(255, Math.round(sum[c * 5 + 2] / n) + 128));
    out[c * 4 + 3] = Math.round((n / sum[c * 5 + 4]) * 100);
  }
  return out.toString('base64');
}

/**
 * Two grids compared both ways: { dE: the middle difference, far: the share of
 * the product whose colour the other photo does not have at that place, give or
 * take `slack` cells for a slightly different crop, tint: the share that is off
 * by a visible shade, like cream for white, spot: the most far cells that touch
 * each other }. Saving a photo smaller scatters single cells along thin lines;
 * an accent in another colour is a spot. null when either is missing.
 */
export function compareColours(a, b, { slack = 1 } = {}) {
  if (!a || !b) return null;
  const A = Buffer.from(a, 'base64'), B = Buffer.from(b, 'base64');
  if (A.length !== GRID * GRID * 4 || B.length !== A.length) return null;
  const one = (P, Q) => {
    let cells = 0, far = 0, tint = 0;
    const gaps = [], off = new Set();
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      const i = (y * GRID + x) * 4;
      if (P[i + 3] < 50) continue;
      cells++;
      let best = Infinity;
      for (let v = Math.max(0, y - slack); v <= Math.min(GRID - 1, y + slack); v++) for (let u = Math.max(0, x - slack); u <= Math.min(GRID - 1, x + slack); u++) {
        const j = (v * GRID + u) * 4;
        if (Q[j + 3] >= 20) best = Math.min(best, apart(P, i, Q, j));
      }
      if (best > CELL_DE) { far++; off.add(y * GRID + x); }
      if (best > TINT_DE) tint++;
      gaps.push(Math.min(best, 100));
    }
    let spot = 0;
    for (const c of off) {
      const todo = [c];
      let n = 0;
      off.delete(c);
      while (todo.length) {
        const k = todo.pop(), x = k % GRID;
        n++;
        for (const [u, v] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
          const j = k + v * GRID + u;
          if (x + u >= 0 && x + u < GRID && off.delete(j)) todo.push(j);
        }
      }
      spot = Math.max(spot, n);
    }
    return { cells, far, tint, spot, gaps };
  };
  const p = one(A, B), q = one(B, A), cells = Math.min(p.cells, q.cells);
  if (!cells) return null;
  return { dE: Number(median([...p.gaps, ...q.gaps]).toFixed(1)), far: Number(Math.max(p.far / p.cells, q.far / q.cells).toFixed(4)), tint: Number(Math.max(p.tint / p.cells, q.tint / q.cells).toFixed(4)), spot: Math.max(p.spot, q.spot) };
}

// How much may differ and still be the same colours in the same places. Drawn
// shoes re-saved at two thirds of the size reach 0.017 and single cells; a heel
// tab in another colour is 0.047 and a spot of 18.
const FAR_MAX = Number(process.env.FAR_MAX || 0.02);
const SPOT_MAX = 2;
const TINT_MAX = 0.04;
/** `strict` also refuses a shade: the same photo has no reason to differ in one. */
export const coloursAgree = (c, { strict = false } = {}) => Boolean(c && c.far <= FAR_MAX && c.spot <= SPOT_MAX && (!strict || c.tint <= TINT_MAX));

/** The colours of a whole photo with its border trimmed, to go with its fingerprint. */
export async function photoColours(buf) {
  const trimmed = await sharp(buf).trim({ threshold: 12 }).toBuffer().catch(() => buf);
  const { data, info } = await sharp(trimmed).resize(GRID * 8, GRID * 8, { fit: 'fill' }).flatten({ background: '#ffffff' }).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return colourGrid(toLab(data, info.width * info.height), info.width, info.height);
}
