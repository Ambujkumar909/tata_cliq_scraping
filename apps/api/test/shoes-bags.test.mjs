// Shoes and bags. One brand's shoes share a price and a shape, and differ by a
// swoosh, a heel tab or a number in the title. The photos here are drawn, and
// the shape scores are set by hand; the rest is the real decision.
// Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-shoes-'));
process.env.REDIS_URL = '';
const { cacheSet } = await import('../src/cache/fetch-cache.mjs');
const { anchorGallery } = await import('../src/lib/garmentsim.mjs');
const { colourGrid, compareColours, coloursAgree, cutFromBackdrop, middleColour, photoColours, toLab } = await import('../src/lib/photocolour.mjs');
const { photoPrint, printDistance } = await import('../src/lib/photoprint.mjs');
const { pickObject } = await import('../src/matching/matcher.mjs');
const { modelMatch } = await import('../src/matching/objects.mjs');
const { hardGates } = await import('../src/matching/evidence.mjs');

const NAVY = '#1f2a44', RED = '#c0202a';
function draw({ upper = NAVY, swoosh = '#ffffff', heel = swoosh, bg = '#ffffff', busy = false, move = 0, scale = 1, quality = 88 } = {}) {
  const wall = busy ? Array.from({ length: 60 }, (_, i) => `<rect x="${(i * 97) % 600}" y="${(i * 61) % 450}" width="70" height="50" fill="hsl(${(i * 47) % 360} 45% ${35 + (i % 5) * 9}%)"/>`).join('') : '';
  const body = 'M80 190 Q110 120 190 140 L300 210 Q400 235 500 260 Q545 280 540 310 L80 310 Z';
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="450"><defs><linearGradient id="s" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></linearGradient></defs>
    <rect width="600" height="450" fill="${bg}"/>${wall}<g transform="translate(${move}) translate(300 225) scale(${scale}) translate(-300 -225)"><path d="${body}" fill="${upper}"/><path d="${body}" fill="url(#s)"/><path d="M80 190 Q90 160 105 150 L120 230 L80 240 Z" fill="${heel}"/>
    <path d="M150 230 Q200 300 400 245 Q220 330 140 270 Z" fill="${swoosh}"/><path d="M75 308 L545 308 Q550 340 520 342 L90 342 Q70 340 75 308 Z" fill="#f4f4f0" stroke="#999"/></g></svg>`)).jpeg({ quality }).toBuffer();
}
const sizeGuide = () => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500"><rect width="500" height="500" fill="#fff"/>${Array.from({ length: 9 }, (_, i) => `<rect x="${20 + (i % 3) * 150}" y="${20 + i * 50}" width="${120 + i * 20}" height="34" fill="#${i % 2 ? '333' : '888'}"/>`).join('')}</svg>`)).jpeg().toBuffer();

async function read(buf) { // what the photo worker reads, without the models
  const { data, info } = await sharp(buf).resize({ height: 512, withoutEnlargement: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const lab = toLab(data, info.width * info.height), mask = cutFromBackdrop(lab, info.width, info.height)?.mask ?? null;
  return { lab: mask && middleColour(lab, mask), grid: colourGrid(lab, info.width, info.height, mask), ph: await photoPrint(buf), pc: await photoColours(buf) };
}
// Every photo's shape is a point on a circle; the angle between two sets their score.
const files = new Map(), realFetch = globalThis.fetch;
let n = 0;
async function photo(image, shape = 1, region = 'footwear', extra = {}) {
  const url = `https://photos.example/${++n}.jpg`, buf = await image, v = new Float32Array(384);
  v[0] = shape; v[1] = Math.sqrt(1 - shape * shape);
  files.set(url, buf);
  await cacheSet(`garm:v4:s512:${region}:${url}`, { v: Buffer.from(v.buffer).toString('base64'), ...await read(buf), ...extra }, 600);
  return url;
}
before(() => { globalThis.fetch = async (u) => (files.has(String(u)) ? new Response(files.get(String(u))) : new Response('', { status: 404 })); });
after(() => { globalThis.fetch = realFetch; });

const TH = { agree: 0.92, conflict: 0.95 };
async function decide(ours, theirs, { region = 'footwear' } = {}) {
  const anchor = { id: 'MP1', brand: 'Acme', title: 'Acme Men Edgeride Navy Sneakers', color: 'Navy', mrp: 3999, ...ours, image: ours.photos[0] };
  const c = { id: '1', brand: 'Acme', title: 'Acme Men Edgeride Sneakers', color: 'Navy', mrp: 3999, ...theirs, image: theirs.photos[0], images: theirs.photos };
  const { verification } = await pickObject({ product: anchor, garment: anchorGallery(ours.photos, region), imageRegion: region }, [{ c, g: hardGates(anchor, c) }], TH);
  return verification;
}

test('two colourways of one shoe give the same fingerprint, and the colours by place tell them apart', async () => {
  const navy = await draw(), black = await draw({ upper: '#15161a' });
  assert.ok(printDistance(await photoPrint(navy), await photoPrint(black)) <= 12, 'the fingerprint alone calls them one photo');
  const a = await photoColours(navy);
  for (const [name, other] of Object.entries({ black: { upper: '#15161a' }, swoosh: { swoosh: RED, heel: '#ffffff' }, heel: { heel: RED } })) {
    assert.ok(!coloursAgree(compareColours(a, await photoColours(await draw(other)))), name);
  }
  assert.ok(coloursAgree(compareColours(a, await photoColours(await draw({ quality: 60 }))), { strict: true }), 're-saved');
  assert.equal(compareColours(a, null), null);
});

test('colour is read from a plain backdrop, and not from a busy one', async () => {
  const plain = await read(await draw({ bg: '#f2f2f2' })), busy = await read(await draw({ busy: true }));
  assert.ok(plain.lab[2] < -5, `navy, not the backdrop: ${plain.lab}`);
  assert.equal(busy.lab, null);
});

test('a near-identical pair whose colour cannot be read is approved on its photos', async () => {
  const v = await decide({ photos: [await photo(draw({ busy: true }))] }, { photos: [await photo(draw({ busy: true, quality: 70 }), 0.98)] });
  assert.deepEqual([v.level, v.via], ['verified', 'shared_photos']);
});

test('the shared photo may be any of either listing', async () => {
  const top = () => draw({ move: 40, scale: 0.6, busy: true });
  const v = await decide({ photos: [await photo(draw()), await photo(top())] }, { photos: [await photo(top(), 0.7), await photo(draw({ scale: 0.8, move: -60, busy: true }), 0.6)] });
  assert.deepEqual([v.level, v.via], ['verified', 'shared_photos'], 'their main photo is our second');
});

test('another photo of the same shoe is approved on shape only when nearly certain, or with the model number in both titles', async () => {
  const another = { ph: '01'.repeat(128) }; // not the same photo
  const pair = async (score, { title, mrp = 3999, ...theirs } = {}) => (await decide({ ...(title && { title }), photos: [await photo(draw())] }, { ...(title && { title }), mrp, ...theirs, photos: [await photo(draw({ scale: 0.9 }), score, 'footwear', another)] })).level;
  const n21 = 'Acme Elan 21 Sneakers';
  assert.deepEqual([await pair(0.97), await pair(0.95), await pair(0.93, { title: n21 }), await pair(0.91, { title: n21 })], ['verified', 'review', 'verified', 'review']);
  assert.deepEqual([await pair(0.95, { title: n21, mrp: 3799 }), await pair(0.97, { title: n21, mrp: 3799 })], ['review', 'verified'], 'another MRP asks for more');
  assert.equal(await pair(0.7), 'none');
});

for (const [name, other] of Object.entries({ 'black for navy': { upper: '#15161a' }, 'a red swoosh': { swoosh: RED, heel: '#ffffff' }, 'a red heel tab': { heel: RED }, 'a lighter blue': { upper: '#4a6fb5' } })) {
  test(`near twin in another colour is never approved: ${name}`, async () => {
    for (const color of ['Navy', null]) for (const title of ['Acme Men Edgeride Sneakers', 'Acme Men Edgeride 21 Sneakers']) {
      const v = await decide({ title: 'Acme Men Edgeride 21 Sneakers', photos: [await photo(draw()), await photo(draw({ scale: 0.7, busy: true }))] }, { title, color, photos: [await photo(draw(other), 0.995)] });
      assert.notEqual(v.level, 'verified', `${color} ${title}`);
      assert.equal(v.doubt, 'colour');
    }
  });
}

test('white and cream are two colours, even where the shops say nothing', async () => {
  const v = await decide({ color: 'White', photos: [await photo(draw({ upper: '#f7f7f5', swoosh: '#cccccc' }))] }, { color: null, title: 'Acme Edgeride Sneakers', photos: [await photo(draw({ upper: '#f3ead2', swoosh: '#cccccc' }), 0.99)] });
  assert.notEqual(v.level, 'verified');
});

test('shops that name two colours are left to a person, even with the same photo', async () => {
  const v = await decide({ photos: [await photo(draw())] }, { color: 'Black', photos: [await photo(draw({ quality: 70 }), 0.99)] });
  assert.deepEqual([v.level, v.doubt], ['review', 'colour']);
});

test('near twin of another model is never approved, even with the same photo', async () => {
  for (const [a, b] of [['Acme Men Elan 21 Navy Sneakers', 'Acme ELAN 22 Men Sneakers'], ['Acme C6030 001 Navy Sneakers', 'Acme C6030 065 Sneakers'], ['Acme Grand Court 2.0 Navy Sneakers', 'Men Grand Court 3.0 Sneakers']]) {
    const v = await decide({ title: a, photos: [await photo(draw())] }, { title: b, photos: [await photo(draw({ quality: 70 }), 0.99)] });
    assert.deepEqual([v.level, v.doubt], ['review', 'model'], `${a} / ${b}`);
    const far = await decide({ title: a, photos: [await photo(draw())] }, { title: b, photos: [await photo(draw({ scale: 0.8 }), 0.9)] });
    assert.equal(far.level, 'none', 'a clear other model does not take a person\'s time');
  }
});

test('another model name is not approved on shape', async () => {
  const v = await decide({ title: 'Acme Men Estilo Navy Sneakers', photos: [await photo(draw({ busy: true }))] }, { title: 'Acme Harmony Men Sneakers', photos: [await photo(draw({ scale: 0.8 }), 0.99)] });
  assert.notEqual(v.level, 'verified');
});

test('a size guide in both galleries proves nothing', async () => {
  const v = await decide({ photos: [await photo(draw()), await photo(sizeGuide(), 0.1)] }, { photos: [await photo(draw({ upper: '#6b4a2f', swoosh: '#e8d9b5', scale: 0.8 }), 0.86), await photo(sizeGuide(), 0.1)] });
  assert.notEqual(v.level, 'verified');
});

test('a bag follows the same rules, and its size is part of the model', async () => {
  const pair = async (theirs) => (await decide({ title: 'Acme Voyager Navy 55 cm Trolley Bag', photos: [await photo(draw(), 1, 'bag')] }, { title: theirs, photos: [await photo(draw({ quality: 70 }), 0.98, 'bag')] }, { region: 'bag' })).level;
  assert.equal(await pair('Acme Voyager 55cm Cabin Trolley'), 'verified');
  assert.equal(await pair('Acme Voyager 75 cm Trolley'), 'review');
});

test('titles: numbers, sizes and names', () => {
  const m = (a, b) => modelMatch({ title: a, brand: 'Campus' }, { title: b, brand: 'Campus' });
  assert.deepEqual(m('Campus Men\'s Elan 21 Tan Sneakers', 'Campus ELAN 21 Men Derbys').shared, ['21']);
  assert.equal(m('Campus Men\'s Elan 21 Tan Sneakers', 'Campus ELAN Men Perforations Derbys').conflict, null, 'a missing number is not another number');
  assert.equal(m('Red Chief C6019 CC59 White Sneakers', 'Men C6019 Sneakers').conflict, null);
  assert.equal(m('Campus Estilo Sneakers', 'Campus Evaro Mesh Running Shoes').conflict, 'name');
  assert.equal(m('Campus Lace-Up Sneakers UK 8', 'Campus Men Sneakers 9% off').conflict, null, 'wearer sizes and offers are not models');
  assert.equal(m('30L Backpack', '15.6 inch Laptop Backpack 30 Ltrs').conflict, null);
});

test('footwear words go on to the photos together; a t-shirt does not', () => {
  const gate = (a, b) => hardGates({ brand: 'Acme', title: a }, { brand: 'Acme', title: b });
  assert.deepEqual([gate('Acme Casual Sandals', 'Acme Open Toe Flats').pass, gate('Acme Casual Sandals', 'Acme Open Toe Flats').footwearWords], [true, true]);
  assert.equal(gate('Acme Casual Sandals', 'Acme T-Shirt').pass, false);
  assert.equal(gate('Acme Loafers', 'Acme Handbag').pass, false);
});
