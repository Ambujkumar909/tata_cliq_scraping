// What people read: a fixed code and a plain sentence, never an exception, a
// host's name for its own defences, or a note one developer left another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.CACHE_DIR = mkdtempSync(join(tmpdir(), 'pl-words-'));
process.env.API_TOKEN = 't'.repeat(40);
process.env.AUTH_SECRET = 's'.repeat(40);
const { REASONS, reasonOf, reasonText, toReason } = await import('../src/lib/reasons.mjs');
const { build } = await import('../src/server.mjs');
const { anchorErrorMessage } = await import('../src/lib/anchor.mjs');

const root = new URL('../src', import.meta.url).pathname;
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs'));

test('a failure becomes one of the fixed codes, whatever was thrown', () => {
  assert.equal(reasonOf(Object.assign(new Error('x'), { name: 'AbortError' }), 't'), 'timeout');
  assert.equal(reasonOf(Object.assign(new Error('HTTP 403'), { status: 403 }), 't'), 'blocked');
  assert.equal(reasonOf(new TypeError('fetch failed: ECONNRESET 10.0.0.1'), 't'), 'shop_unreachable');
  assert.equal(toReason('akamai-ip-block'), 'blocked', 'comparisons saved earlier');
  assert.equal(toReason('Unexpected token < in JSON'), 'page_not_read');
  for (const code of Object.keys(REASONS)) assert.equal(toReason(code), code);
  assert.ok(reasonText('fetch failed') && !/fetch/.test(anchorErrorMessage('MP1', 'fetch failed')));
});

test('no route puts an exception into its answer', () => {
  for (const f of files.filter((x) => /^(routes|sources|matching|import)\b/.test(x) && !/ajio-(session|chart)/.test(x))) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const [line] of src.matchAll(/^.*(?:reason|message|error): (?:err|e|error)\b(?!\??\.status ===).*$/gm)) {
      assert.ok(/supplied-read/.test(f) && /err\.message/.test(line), `${f}: ${line.trim()}`);
    }
  }
});

test('a request that goes wrong gets a sentence, not the framework\'s words', async () => {
  const app = await build();
  await app.ready();
  const headers = { authorization: `Bearer ${process.env.API_TOKEN}`, 'content-type': 'application/json' };
  const bad = await app.inject({ method: 'POST', url: '/api/auth/login', headers, payload: '{"email":' });
  assert.deepEqual([bad.statusCode, bad.json()], [400, { error: 'bad_request', message: 'That request could not be read.' }]);
  const signed = await app.inject({ method: 'GET', url: '/api/import/none', headers });
  assert.equal(signed.json().message, 'Please sign in.');
  await app.close();
});

test('messages have no long dashes, and comments carry no notes to self', () => {
  for (const f of files.filter((x) => /^(routes|export|import|matching)\b/.test(x))) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const [line] of src.matchAll(/^(?!\s*(?:\/\/|\*|\/\*)).*(['"`])[^'"`\n]+ — [^'"`\n]*\1.*$/gm)) assert.ok(/console\.|\[import\]/.test(line) || /\/\/.* — /.test(line), `${f}: ${line.trim()}`);
  }
  for (const f of files) for (const [line] of readFileSync(join(root, f), 'utf8').matchAll(/^.*\b(?:TODO|FIXME|HACK|XXX|ponytail)\b.*$/gm)) assert.fail(`${f}: ${line.trim()}`);
});
