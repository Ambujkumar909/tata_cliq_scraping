// The anchor's gender arms the gender gate, so a wrong one silently discards
// the true ditto. CLIQ's own `gender` field is sometimes wrong while its
// breadcrumb (where the product is actually filed) is right — both real cases
// below came from a held-out audit.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { genderFromDetail } from '../src/matching/matcher.mjs';

test('breadcrumb beats a wrong gender field (men\'s sweatshirt tagged Women)', () => {
  assert.equal(genderFromDetail({ gender: 'Women', categoryPath: ["Men's Clothing", 'Casual Wear', 'Sweatshirts'] }), 'men');
});
test('breadcrumb beats a wrong gender field (women\'s skirt tagged Men)', () => {
  assert.equal(genderFromDetail({ gender: 'Men', categoryPath: ["Women's Clothing", 'Western wear', 'Skirts'] }), 'women');
});
test('field used when there is no breadcrumb', () => {
  assert.equal(genderFromDetail({ gender: 'Women', categoryPath: [] }), 'women');
});
test('agreeing field and breadcrumb', () => {
  assert.equal(genderFromDetail({ gender: 'Men', categoryPath: ["Men's Clothing", 'Jeans'] }), 'men');
});
test('nothing known -> null (the gate then does not reject)', () => {
  assert.equal(genderFromDetail({}), null);
  assert.equal(genderFromDetail(null), null);
});
// Never less precise than the field: "kids" is compatible with girls, so a
// correct "Boys" must survive a broad "Kids" breadcrumb.
test('most specific breadcrumb wins (Kids > Boys Clothing -> boys)', () => {
  assert.equal(genderFromDetail({ gender: null, categoryPath: ['Kids', 'Boys Clothing', 'T-shirts'] }), 'boys');
});
test('field refines a broad breadcrumb it agrees with (Kids + Boys -> boys)', () => {
  assert.equal(genderFromDetail({ gender: 'Boys', categoryPath: ['Kids', 'Clothing'] }), 'boys');
});
test('field cannot contradict the breadcrumb (Kids + Men -> kids)', () => {
  assert.equal(genderFromDetail({ gender: 'Men', categoryPath: ['Kids', 'Clothing'] }), 'kids');
});
test('unisex breadcrumb refined by an agreeing field (Unisex + Women -> women)', () => {
  assert.equal(genderFromDetail({ gender: 'Women', categoryPath: ['Unisex', 'Watches'] }), 'women');
});
