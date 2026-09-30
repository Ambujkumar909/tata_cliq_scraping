/**
 * Outbound-network accounting: every request the server makes, by destination.
 *
 * Installed once at startup by wrapping global fetch — every adapter (CLIQ,
 * Myntra, Ajio, image CDNs) already calls it, so this measures real traffic
 * without touching them. Reported by /api/telemetry; the A/B harness diffs it
 * before and after each run.
 */
const buckets = {};
const bucketOf = (url) => {
  let h = '';
  try { h = new URL(url).hostname; } catch { return 'other'; }
  if (h.startsWith('img.') && h.endsWith('tatacliq.com')) return 'cliq_image';
  if (h.endsWith('tatacliq.com')) return 'cliq_api';
  if (h.endsWith('myntassets.com')) return 'myntra_image';
  if (h.endsWith('myntra.com')) return 'myntra_api';
  if (h.startsWith('assets.') && h.endsWith('ajio.com')) return 'ajio_image';
  if (h.endsWith('ajio.com')) return 'ajio_api';
  return 'other';
};

if (!globalThis.fetch.__netstats) {
  const inner = globalThis.fetch;
  const counted = async (input, init) => {
    const b = (buckets[bucketOf(typeof input === 'string' ? input : input?.url ?? String(input))] ??= { requests: 0, failed: 0, ms: 0, bytes: 0, unsized: 0 });
    const t = performance.now();
    b.requests++;
    try {
      const res = await inner(input, init);
      if (!res.ok) b.failed++;
      // Wire (compressed) size, which is what a metered proxy bills. Streamed
      // responses without a length are counted separately, not guessed.
      const len = Number(res.headers.get('content-length'));
      if (len > 0) b.bytes += len; else b.unsized++;
      return res;
    } catch (err) {
      b.failed++;
      throw err;
    } finally {
      b.ms += performance.now() - t;
    }
  };
  counted.__netstats = true;
  globalThis.fetch = counted;
}

/** Per-destination { requests, failed, avgMs } plus a total. */
export function netStats() {
  const out = {}; let requests = 0, failed = 0, ms = 0, bytes = 0, unsized = 0;
  for (const [k, b] of Object.entries(buckets)) {
    out[k] = { requests: b.requests, failed: b.failed, avgMs: b.requests ? Math.round(b.ms / b.requests) : 0, mb: Number((b.bytes / 1048576).toFixed(2)), unsized: b.unsized };
    requests += b.requests; failed += b.failed; ms += b.ms; bytes += b.bytes; unsized += b.unsized;
  }
  out.total = { requests, failed, avgMs: requests ? Math.round(ms / requests) : 0, mb: Number((bytes / 1048576).toFixed(2)), unsized };
  return out;
}
