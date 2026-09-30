import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probeAjioListing } from '../src/sources/ajio.mjs';

test('the Ajio probe returns the remembered colourway, never a sibling of the same style', async () => {
  const product = (colour) => ({ code: `465804153_${colour}`, name: 'Men Half Shirt', brandName: 'DAMENSCH', url: `/damensch-men-half-shirt/p/465804153_${colour}`,
    imageUrl: `https://assets.ajio.com/${colour}.jpg`, price: { value: 1149 }, segmentNameText: 'Men' });
  globalThis.fetch = async () => new Response(JSON.stringify({ products: [product('peach'), product('white')], pagination: { totalCount: 2 } }), { status: 200 });
  const hit = await probeAjioListing({ id: 'x', url: 'https://www.ajio.com/damensch-men-half-shirt/p/465804153_white', listing: {} });
  assert.ok(hit, 'found');
  assert.ok(hit.url.endsWith('/p/465804153_white'), `got ${hit.url}`);
  assert.equal(await probeAjioListing({ id: 'y', url: 'https://www.ajio.com/x/p/465804153_black', listing: {} }), null, 'a colourway no longer listed is gone');
});
