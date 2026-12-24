// Tata CLiQ Luxury listings are "not available" on the main product API and
// live only on luxury.tatacliq.com, whose page embeds the PDP payload.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { luxuryPdpFromHtml } from '../src/sources/tatacliq.mjs';

const page = (pdp) => `<html><script>window.initialData = ${JSON.stringify({ footerData: { a: '}{' }, ...(pdp ? { productDescriptionData: pdp } : {}) })};</script></html>`;
const pdp = {
  status: 'SUCCESS', productListingId: 'MP000000031757968', productName: 'Calvin Klein Jeans Mens Beige Regular Fit Solid Jacket',
  mrpPrice: { doubleValue: 12999 }, winningSellerPrice: { doubleValue: 7799 },
  galleryImagesList: [{ galleryImages: [{ key: 'luxuryThumbnail', value: '//img/58.jpeg' }, { key: 'luxuryProduct', value: '//img/658.jpeg' }] }],
};

test('the luxury page yields the PDP payload, its gallery keyed like the main site', () => {
  const d = luxuryPdpFromHtml(page(pdp), 'MP000000031757968');
  assert.equal(d.productName, pdp.productName);
  assert.equal(d.site, 'https://luxury.tatacliq.com');
  assert.deepEqual(d.galleryImagesList[0].galleryImages.map((g) => g.key), ['luxuryThumbnail', 'product']);
});

test('an unknown id (the luxury home page) or another listing is not a product', () => {
  assert.equal(luxuryPdpFromHtml(page(null), 'MP000000000000001'), null);
  assert.equal(luxuryPdpFromHtml(page(pdp), 'MP000000000000001'), null);
  assert.equal(luxuryPdpFromHtml('<html>blocked</html>', 'MP000000031757968'), null);
});
