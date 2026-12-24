// A match proven on one shop is used to search the other. What it finds is
// still proven against Tata CLiQ's own product. The shops are stand-ins.
// Run: npm test
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const dir = mkdtempSync(join(tmpdir(), 'pl-cross-'));
Object.assign(process.env, { CACHE_DIR: dir, REDIS_URL: '', PACE_RATE: '100000', PACE_BURST: '100000', PACE_MIN_GAP: '0', PACE_JITTER: '1', FETCH_RETRIES: '0', MRP_SWEEP: 'false', DEEP_SEARCH: 'false' });
const { cacheSet } = await import('../src/cache/fetch-cache.mjs');
const { matchAnchor } = await import('../src/matching/matcher.mjs');
const { guideQueries, buildQueries } = await import('../src/lib/normalize.mjs');

const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
const other = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="280" height="320"><rect width="280" height="320" fill="#fff"/><path d="M20 60 L130 20 L250 90 L190 300 L60 260 Z" fill="#24324f"/></svg>')).jpeg().toBuffer();
const shirt = await sharp({ create: { width: 200, height: 260, channels: 3, background: '#24324f' } }).extend({ top: 30, bottom: 30, left: 40, right: 40, background: '#ffffff' }).jpeg().toBuffer();
// How alike each photo is to Tata CLiQ's (1 = the same).
const photo = async (name, score) => {
  const v = new Float32Array(384); v[0] = score; v[1] = Math.sqrt(1 - score * score);
  await cacheSet(`garm:v3:s512:top:https://photos.example/${name}.jpg`, { v: Buffer.from(v.buffer).toString('base64'), lab: [20, 2, -18], ph: null }, 600);
};
const img = (n) => `https://photos.example/${n}.jpg`;
let world, asked, brand;
const words = (u) => decodeURIComponent(String(u)).replace(/[+/-]/g, ' ').toLowerCase();
const realFetch = globalThis.fetch;
before(async () => {
  for (const [n, s] of Object.entries({ ours: 1, twin: 0.99, other: 0.6, near: 0.9 })) await photo(n, s);
  globalThis.fetch = async (input) => {
    const u = String(input?.url ?? input), host = new URL(u).hostname;
    if (host === 'photos.example') return new Response(/ours|twin/.test(u) ? shirt : other);
    if (host.endsWith('tatacliq.com')) return json({ productName: 'Acme Men Navy Shirt', brandName: brand, productColor: 'Navy', mrpPrice: { doubleValue: 2000 }, winningSellerPrice: { doubleValue: 1000 }, categoryHierarchy: [{ category_name: "Men's Clothing" }], galleryImagesList: [], seo: {} });
    const shop = host.endsWith('ajio.com') ? 'ajio' : 'myntra';
    asked[shop].push(words(u));
    const found = world[shop](words(u));
    if (shop === 'ajio') return json({ pagination: { totalCount: found.length, totalPages: 1 }, products: found.map((p) => ({ code: `${p.id}001`, brandName: brand, name: p.title, segmentNameText: 'Men', brickNameText: 'Shirts', wasPriceData: { value: 2000 }, price: { value: 900 }, url: `/acme/p/${p.id}_navy`, imageUrl: img(p.photo), fnlColorVariantData: { colorGroup: `${p.id}_navy` } })) });
    const products = found.map((p) => ({ productId: p.id, brand, productName: p.title, primaryColour: 'Navy Blue', gender: 'Men', articleType: 'Shirts', mrp: 2000, price: 950, sizes: 'S,M', landingPageUrl: `shirts/acme/x/${p.id}/buy`, searchImage: img(p.photo), images: [] }));
    return u.includes('/gateway/') ? json({ totalCount: products.length, products, hasNextPage: false }) : new Response(`<script>window.__myx = ${JSON.stringify({ searchData: { results: { totalCount: products.length, products } } })}</script>`);
  };
});
after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { asked = { myntra: [], ajio: [] }; });

const LOOKALIKE = { id: 460000009, title: 'Men Checked Shirt', photo: 'other' };
const onMyntra = () => [{ id: 30000001, title: 'Acme Men Mandarin Collar Linen Shirt', photo: 'twin' }];
// Every product gets its own brand and photo, so one test's memory never answers another's.
let n = 0;
const product = async () => { const name = `ours${++n}`; brand = `Acme${'abcdefgh'[n]}`; await photo(name, 1); return { id: `MP${String(700_000_000_000 + n).padStart(15, '0')}`, brand, title: `${brand} Men Navy Shirt`, color: 'Navy', mrp: 2000, price: 1000, image: img(name), url: 'https://www.tatacliq.com/x' }; };
const crossed = (shop) => asked[shop].filter((q) => q.includes('mandarin'));

test('the twin only the other shop\'s words can find is found, and proven against Tata CLiQ\'s product', async () => {
  world = { myntra: onMyntra, ajio: (q) => (q.includes('mandarin') ? [LOOKALIKE, { id: 460000001, title: 'Mandarin Collar Linen Shirt', photo: 'twin' }] : [LOOKALIKE]) };
  const { competitors: c, summary } = await matchAnchor(await product());
  assert.equal(c.myntra.verification.level, 'verified');
  assert.deepEqual([c.ajio.verification.level, c.ajio.foundThrough, c.ajio.product.price], ['verified', 'myntra', 900]);
  assert.ok(c.ajio.why.includes('Found through the match on Myntra'));
  assert.equal(summary.matchedCount, 2);
  assert.ok(crossed('ajio').length >= 1 && crossed('ajio').length <= 3);
});

test('a listing like the other shop\'s but not proven against Tata CLiQ\'s own photo is not approved', async () => {
  world = { myntra: onMyntra, ajio: (q) => (q.includes('mandarin') ? [{ id: 460000002, title: 'Mandarin Collar Linen Shirt', photo: 'near' }] : [{ ...LOOKALIKE, id: 460000012 }]) };
  const { competitors: c, summary } = await matchAnchor(await product());
  assert.equal(c.ajio.verification.level, 'review');
  assert.equal(summary.matchedCount, 1);
});

test('nothing more is asked when both shops are proven, or neither is', async () => {
  const twin = [{ id: 460000003, title: 'Mandarin Collar Linen Shirt', photo: 'twin' }];
  world = { myntra: onMyntra, ajio: () => twin };
  await matchAnchor(await product());
  assert.equal(crossed('ajio').length, 0);
  world = { myntra: () => [], ajio: () => [] };
  await matchAnchor(await product());
  assert.equal(crossed('ajio').length + crossed('myntra').length, 0);
});

test('a "no match" already asked with that listing is not asked with it again', async () => {
  world = { myntra: onMyntra, ajio: () => [{ ...LOOKALIKE, id: 460000014 }] };
  const p = await product();
  const one = await matchAnchor(p), before = crossed('ajio').length;
  assert.equal(one.competitors.ajio.status, 'no_match');
  assert.ok(before >= 1);
  assert.ok(!('across' in one.competitors.ajio));
  asked.ajio.length = 0;
  const two = await matchAnchor(p);
  assert.deepEqual([two.competitors.ajio.status, asked.ajio.length], ['no_match', 0]);
});

test('the other shop\'s words: only what was not asked, three questions at most', () => {
  const a = { brand: 'Campus', title: "Campus Men's Elan 21 Tan Sneakers", color: 'Tan', gender: 'men', styleCode: 'CG-22G-1021' };
  const q = guideQueries(a, { brand: 'Campus Shoes', title: 'Campus ELAN Men Perforations Derbys', color: 'Brown', articleType: 'Casual Shoes' });
  assert.ok(q.length > 0 && q.length <= 3);
  assert.ok(q.some((x) => x.includes('perforations')) && q.some((x) => x.includes('22g')), q.join(' | '));
  assert.ok(q.every((x) => !buildQueries(a).includes(x)));
  assert.deepEqual([...guideQueries({ brand: 'Acme', title: 'Acme Blue Shirt', color: 'Blue', gender: 'men' }, { brand: 'Acme', title: 'Acme Men Shirt', color: 'Blue' })], []);
});
