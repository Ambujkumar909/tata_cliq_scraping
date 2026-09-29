// Garment type gates every match (a kurta is never a pair of trousers), so a
// wrong type silently discards true dittos. Each case here was a real audit miss.
// Run: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectGarment } from '../src/lib/normalize.mjs';

const CASES = [
  // "X with Y": the product is X (kurta sets were read as trousers once palazzos became trousers)
  ['Span Women Ethnic Motifs Printed Regular Kurta with Palazzos', 'kurta'],
  ['Anarkali Kurta with Trousers & Dupatta', 'kurta'],
  ['Kurta Set with Dupatta', 'kurta'],
  ['Women Top with Shrug', 'top'],
  ['Men Shirt with Pocket', 'shirt'],
  ['Polo T-shirt with Tipping', 'polo'],
  // no garment before "with" → the whole title decides
  ['Women Printed with Palazzos', 'trousers'],
  // palazzos / leggings / culottes are trousers
  ['Biba White Cotton Palazzos', 'trousers'],
  ['High Waist Leggings', 'trousers'],
  // "high-top" is footwear, not a top
  ['Converse Unisex Chuck Taylor All Star High-Top Sneakers', 'shoes'],
  ['Nike Low Top Shoes', 'shoes'],
  ['Roadster Women Crop Top', 'top'],
  ['Span Brown Cotton Regular Fit Printed Kurta Set', 'kurta'],
];

for (const [title, want] of CASES) {
  test(`${want} <- ${title}`, () => assert.equal(detectGarment(title), want));
}
