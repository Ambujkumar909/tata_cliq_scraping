// What we ask the marketplaces must be able to reach the twin: every important
// title word is searched, and the exact-MRP sweep covers every price a listing
// near CLIQ's MRP can sell at. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQueries, importantWords, tokens, detectGarment, stripBrand } from '../src/lib/normalize.mjs';
import { myntraBands, SWEEP_MRP_SPREAD } from '../src/sources/myntra.mjs';
import { ajioSweepQuery } from '../src/sources/ajio.mjs';

const asked = (a) => new Set(buildQueries(a).flatMap((q) => tokens(q, { keepStop: true })));

test('every important title word is in some query (the words that hid three twins)', () => {
  const cases = [
    [{ brand: 'U.S. Polo Assn.', title: "U.S. Polo Assn. Denim Co. Men's Connor Bootcut  Blue Jeans Regular", color: 'Blue', gender: 'men' }, ['connor', 'bootcut']],
    [{ brand: 'Tommy Hilfiger', title: 'TOMMY HILFIGER Formington Pro Burgundy Small Overnighter', color: 'Burgundy', gender: 'men' }, ['overnighter', 'formington']],
    [{ brand: "Levi's", title: "Men's 512 Dark Indigo Slim Tapered Fit Mid Rise Jeans", color: 'Dark Blue', gender: 'men' }, ['512', 'slim', 'tapered']],
    [{ brand: 'adidas', title: 'adidas W Z.N.E. Wv P Blue  Relaxed Fit Sports Trackpants', color: 'Blue', gender: 'women' }, ['relaxed', 'trackpants']],
  ];
  for (const [a, must] of cases) {
    const q = asked(a);
    for (const w of [...must, ...importantWords(a)]) assert.ok(q.has(w), `${a.title}: "${w}" never searched`);
  }
});

test('brand, gender, colour and filler are not spent as words', () => {
  const w = importantWords({ brand: 'Nike', title: "Nike Women's CALM ELEVATION Team Crimson & Peony Slides", color: 'Team Crimson & Peony' });
  assert.deepEqual(w, ['slides', 'calm', 'elevation']);
});

test('a watch line named like a garment is still a watch', () => {
  assert.equal(detectGarment(stripBrand('Fastrack 38024PP65W Tees Unisex Analog Watch', 'Fastrack')), 'watch');
  assert.equal(detectGarment('men graphic printed tees'), 'tshirt');
});

test('the Myntra bands reach every listing within the MRP spread, at any discount', () => {
  const parse = (rf) => { const [p, d] = rf.split('::'); const n = (s) => s.split(':')[1].split('_')[0].split('.')[0]; return { plo: +n(p), phi: +p.split(' TO ')[1], dlo: +n(d), dhi: +d.split(' TO ')[1] }; };
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 20000; i++) {
    const M = Math.round(300 + rnd() * 20000);
    const m = M * (1 - SWEEP_MRP_SPREAD + 2 * SWEEP_MRP_SPREAD * rnd()); // a listing's MRP inside the spread
    const pct = Math.floor(rnd() * 96); // its discount, as Myntra rounds it
    const price = m * (1 - (pct + rnd() * 0.999) / 100);
    const hit = myntraBands(M).map(parse).some((b) => b.dlo <= pct && pct <= b.dhi && b.plo <= price && price <= b.phi);
    assert.ok(hit, `MRP ${M}: listing MRP ${m.toFixed(0)} at ${pct}% (price ${price.toFixed(0)}) is in no band`);
  }
});

test('Ajio sweep asks only the price buckets a twin can sell in', () => {
  const q = ajioSweepQuery('u s polo assn men jeans', { brand: 'U.S. Polo Assn.', categories: ['Men - Jeans'], mrp: 2999 });
  assert.match(q, /:relevance:brand:U\.S\. Polo Assn\.:l1l3nestedcategory:Men - Jeans:pricerange:Below Rs\.500/);
  assert.match(q, /:pricerange:Rs\.2501-5000$/, 'up to the bucket holding MRP');
  assert.doesNotMatch(q, /Above Rs\.5000/);
  assert.doesNotMatch(ajioSweepQuery('x', { brand: 'B', categories: ['Men - Watches'], mrp: 9000 }), /pricerange/, 'every bucket = no price filter');
});
