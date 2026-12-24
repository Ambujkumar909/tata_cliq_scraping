// Every code the server can send has a plain sentence here, and anything
// unexpected becomes a neutral one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const here = fileURLToPath(new URL('..', import.meta.url));
const source = readFileSync(join(here, 'lib/messages.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const m = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

const files = (dir, re) => readdirSync(dir, { recursive: true }).filter((f) => re.test(f) && !/node_modules|\.next/.test(f)).map((f) => [f, readFileSync(join(dir, f), 'utf8')]);
const api = files(join(here, '../api/src'), /\.mjs$/);
const codes = (re) => [...new Set(api.flatMap(([, s]) => [...s.matchAll(re)].map((x) => x[1])))];
const fallback = m.errorText('a_code_nobody_knows', 418, 'TypeError: x is undefined');

test('every error code has its own sentence', () => {
  const found = codes(/reply\.code\(\d+\)\.send\(\{ error: '([a-z_]+)'/g);
  assert.ok(found.length > 30, `only ${found.length} codes found: has the server changed how it answers?`);
  for (const code of found) {
    const said = m.errorText(code, 400, '');
    assert.notEqual(said, fallback, `${code} has no sentence`);
    assert.match(said, /^[A-Z][^_{}<>]+[.!]$/, `${code}: ${said}`);
  }
});

test('every logged action has a name', () => {
  for (const a of codes(/action: '([a-z]+\.[a-z._]+)'/g)) assert.notEqual(m.actionLabel(a), 'Other activity', a);
});

test('what was not expected is never shown as it came', () => {
  for (const text of ['TypeError: fetch failed', 'ECONNRESET 10.0.0.1', 'bad_kind', 'HTTP 502', '<html>', 'undefined', '{"error":1}']) {
    assert.equal(m.presentable(text), false, text);
    assert.equal(m.errorText('a_code_nobody_knows', 418, text), fallback);
    assert.equal(m.errorFrom(new Error(text)), fallback);
  }
  for (const s of [undefined, null, '', 'something_new']) {
    assert.ok(m.presentable(m.shopStatus(s).label) && m.presentable(m.shopStatus(s).detail));
    assert.ok(m.presentable(m.chartReason(s)) && m.presentable(m.matchTypeLabel(s)) && m.presentable(m.actionLabel(s)));
  }
});

test('the screens hold no notes to self, long dashes or percent-certain claims', () => {
  for (const dir of ['app', 'components', 'lib']) for (const [f, s] of files(join(here, dir), /\.tsx?$/)) {
    assert.doesNotMatch(s, /\b(TODO|FIXME|HACK|XXX|ponytail)\b/, f);
    // The report builder writes a dash for an empty cell, so these two name it.
    if (!/MatchReport|messages/.test(f)) assert.doesNotMatch(s, /—/, `${f} has a long dash`);
    assert.doesNotMatch(s, /% (confident|certain|sure)/, f);
    assert.doesNotMatch(s, /Tata CLIQ/, `${f}: the shop is spelled Tata CLiQ`);
  }
});
