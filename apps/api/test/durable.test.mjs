// A power cut left two stores as files of zero bytes (2026-10-14). The next
// boot must keep such a file for recovery, and saving must leave no tmp file.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'pl-durable-'));
process.env.CACHE_DIR = dir;
writeFileSync(join(dir, 'registry.json'), Buffer.alloc(4096)); // what the crash left
const { writeDurable } = await import('../src/lib/durable.mjs');
await import('../src/matching/registry.mjs');

test('an unreadable store is moved aside on boot, not written over later', () => {
  const kept = readdirSync(dir).filter((f) => f.startsWith('registry.json.unreadable-'));
  assert.equal(kept.length, 1);
  assert.equal(readFileSync(join(dir, kept[0])).length, 4096, 'the bytes are kept as they were');
  assert.ok(!readdirSync(dir).includes('registry.json'));
});

test('a durable write lands whole, with no tmp file left', async () => {
  const f = join(dir, 'x.json');
  await writeDurable(f, '{"a":1}');
  await writeDurable(f, '{"a":2}');
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { a: 2 });
  assert.ok(!readdirSync(dir).includes('x.json.tmp'));
});
