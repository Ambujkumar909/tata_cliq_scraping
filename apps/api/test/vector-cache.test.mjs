import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeVector } from '../src/lib/garmentsim.mjs';

test('a cached garment vector decodes to exactly itself (pooled Buffers)', () => {
  const v = new Float32Array(384).map((_, i) => Math.sin(i));
  Buffer.from('x'.repeat(100)); // occupy the shared pool first, as a busy server does
  const back = decodeVector(Buffer.from(v.buffer).toString('base64'));
  assert.equal(back.length, 384);
  assert.ok(back.every((x, i) => x === v[i]));
});
