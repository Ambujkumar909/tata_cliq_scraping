import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { fetchImageSignature } from '../src/lib/imagesim.mjs';

const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#3366cc' } }).png().toBuffer();
const stub = (statuses) => {
  const calls = [];
  globalThis.fetch = async (u) => {
    const s = statuses[Math.min(calls.length, statuses.length - 1)]; calls.push(s);
    return s === 200 ? new Response(png, { status: 200 }) : new Response('', { status: s });
  };
  return calls;
};

test('a rate-limited photo is retried, then fingerprinted', async () => {
  const calls = stub([429, 200]);
  const sig = await fetchImageSignature('https://example.test/a.jpg', { region: 'top', timeoutMs: 2000 });
  assert.ok(sig?.dhash, 'fingerprint after retry');
  assert.equal(calls.length, 2);
});

test('a missing photo (404) is not retried', async () => {
  const calls = stub([404]);
  const sig = await fetchImageSignature('https://example.test/b.jpg', { region: 'top', timeoutMs: 2000 });
  assert.equal(sig, null);
  assert.equal(calls.length, 1);
});
