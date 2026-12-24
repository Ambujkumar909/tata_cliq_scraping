// A different list price is evidence against a ditto, and the self-learned
// gate must learn only from its own mistakes. Both rules came from an
// eye-checked 334-listing run (2026-10-12): 6 wrong auto-matches all had a
// different MRP under shape 0.96, and review verdicts had lifted the gate to
// 0.96 for every pair.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-mrp-'));
const { garmentProves } = await import('../src/matching/matcher.mjs');
const { summarize } = await import('../src/matching/proof.mjs');
const { recordVerdict, learnedThresholds, getVerdict } = await import('../src/matching/verdicts.mjs');

test('same MRP proves at the gate; a different MRP needs 0.96', () => {
  assert.ok(garmentProves({ score: 0.93, dE: 2 }, 0.92).ok, 'same MRP, above the gate');
  assert.ok(garmentProves({ score: 0.93, dE: 2 }, 0.92, { mrpGap: 0.004 }).ok, 'rounding is not a difference');
  assert.ok(!garmentProves({ score: 0.9534, dE: 5 }, 0.92, { mrpGap: 0.24 }).ok, "Levi's 512 vs another Levi's");
  assert.ok(!garmentProves({ score: 0.9348, dE: 3 }, 0.92, { mrpGap: 0.059 }).ok, 'Arrow blazer vs a textured one');
  assert.ok(garmentProves({ score: 0.9751, dE: 0.4 }, 0.92, { mrpGap: 0.074 }).ok, 'near-certain shape survives a revised MRP');
  assert.ok(!garmentProves({ score: 0.93, dE: 9 }, 0.92).ok, "a colour shift needs 0.95 (Levi's 512, another wash)");
});

test('the gate learns only from pairs it auto-verified on plain shape at the same MRP', async () => {
  const row = (i, extra) => recordVerdict({ cliqId: `MP${i}`, platform: 'myntra', candidateId: String(i), verdict: 'different', garmentScore: 0.9, ...extra });
  for (let i = 0; i < 20; i++) await row(i, { garmentScore: 0.9499, proof: { level: 'review', via: null, mrpGap: 0 } });
  await row(100, { garmentScore: 0.9534, proof: { level: 'verified', via: null, mrpGap: 0.24 } });
  await row(101, { garmentScore: 0.9307, proof: { level: 'verified', via: 'gate_rescue', mrpGap: 0 } });
  await row(102, { garmentScore: 0.95 }); // recorded before proofs were kept
  await row(104, { garmentScore: 0.93, proof: { level: 'verified', via: null, mrpGap: 0, dE: 9 } }); // colour-shifted: its own bar
  assert.equal(learnedThresholds().agree, 0.92, 'review-level, other-proof and MRP-different rejections do not move the gate');
  await row(103, { garmentScore: 0.931, proof: { level: 'verified', via: null, mrpGap: 0 } });
  assert.equal(learnedThresholds().agree, 0.941, 'a real mistake of the gate tightens it');
});

test('a verdict on one size of a style holds for its sibling listings (same hero photo)', async () => {
  const photo = 'https://img.tatacliq.com/images/i/MP500_1.jpeg';
  await recordVerdict({ cliqId: 'MP500', platform: 'ajio', candidateId: '703625754006', verdict: 'different', photo });
  assert.equal(getVerdict('MP501', 'ajio', '703625754006', photo)?.verdict, 'different', 'another size, same photos');
  assert.equal(getVerdict('MP501', 'ajio', '703625754006'), null, 'no photo, no inheritance');
  assert.equal(getVerdict('MP501', 'myntra', '703625754006', photo), null, 'per platform');
  assert.equal(getVerdict('MP501', 'ajio', '703625754006', 'https://img.tatacliq.com/images/i/OTHER.jpeg'), null, 'a different photo is a different product');
});

test('a comparison summary follows its competitors (a rejected match no longer counts)', () => {
  const myntra = { status: 'matched', verification: { level: 'verified' }, product: { price: 1799 } };
  assert.deepEqual(summarize(1999, { myntra, ajio: { status: 'no_match' } }), { prices: { tatacliq: 1999, myntra: 1799 }, cheapest: { platform: 'myntra', price: 1799 }, matchedCount: 1, reviewCount: 0, outcome: 'matched' });
  assert.deepEqual(summarize(1999, { myntra: { status: 'no_match', rejectedBy: 'human_rejected' }, ajio: { status: 'no_match' } }), { prices: { tatacliq: 1999 }, cheapest: { platform: 'tatacliq', price: 1999 }, matchedCount: 0, reviewCount: 0, outcome: 'no_match' });
});

test('an Ajio verdict follows the listing, whichever size the search leads with', async () => {
  const url = 'https://www.ajio.com/puma-ferrari-ca-pro-leather-sneakers/p/469765305_white';
  await recordVerdict({ cliqId: 'MP600', platform: 'ajio', candidateId: '469765305003', verdict: 'same', candidate: { url } });
  assert.equal(getVerdict('MP600', 'ajio', { id: '469765305001', url })?.verdict, 'same', 'same listing, another size code');
  assert.equal(getVerdict('MP600', 'ajio', { id: '469765305001', url: 'https://www.ajio.com/x/p/469765305_black' }), null, 'another colourway is another listing');
  assert.equal(getVerdict('MP600', 'ajio', '469765305001'), null, 'a bare id with no URL is only itself');
  await recordVerdict({ cliqId: 'MP601', platform: 'myntra', candidateId: '35062259', verdict: 'different', candidate: { url: 'https://www.myntra.com/x/35062259/buy' } });
  assert.equal(getVerdict('MP601', 'myntra', { id: '35062259', url: 'https://www.myntra.com/y/35062259/buy' })?.verdict, 'different', 'Myntra listings are their style id');
});
