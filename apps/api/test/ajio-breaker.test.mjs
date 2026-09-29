// While Ajio's bot wall refuses PDP calls, the breaker must stop asking after
// three refusals (they never recover by retrying) — and one success must close it.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';

test('Ajio PDP breaker stops calling after 3 refusals, reopens on success', async () => {
  let calls = 0, refuse = true;
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/p/')) {
      calls++;
      return refuse ? new Response('denied', { status: 403 }) : new Response(JSON.stringify({ featureData: [] }), { status: 200 });
    }
    return real(url);
  };
  process.env.AJIO_PDP_PROBE_MS = '50';
  const { fetchAjioDetail, ajioPdpBreaker } = await import(`../src/sources/ajio.mjs?t=${Date.now()}`);
  try {
    for (let i = 0; i < 8; i++) {
      const d = await fetchAjioDetail({ id: `T${i}`, brand: 'X' });
      assert.equal(d.available, false);
    }
    assert.equal(calls, 3, 'only the first three refusals hit the network');
    assert.equal(ajioPdpBreaker().open, true);
    assert.equal(ajioPdpBreaker().skipped, 5);
    await new Promise((r) => setTimeout(r, 60)); // probe window passes
    refuse = false;
    const ok = await fetchAjioDetail({ id: 'T-probe', brand: 'X' });
    assert.equal(ok.available, true, 'the probe gets through and succeeds');
    assert.equal(ajioPdpBreaker().open, false, 'success closes the breaker');
  } finally {
    globalThis.fetch = real;
  }
});
