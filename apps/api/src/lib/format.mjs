/** Shared value formatting for API-side report rendering. */

export function inr(n) {
  if (n == null || Number.isNaN(Number(n))) return null;
  return `₹${Math.round(Number(n)).toLocaleString('en-IN')}`;
}

export function pct(n) {
  if (n == null) return null;
  return `${Math.round(n)}%`;
}

/**
 * A size-chart measurement, which is not always a single number.
 *
 * Tata CLiQ publishes plenty of charts as ranges — `"36 - 38"`, `"66 - 68.6"` —
 * and Myntra ships explicit minValue/maxValue alongside value. Reading either
 * with Number() yields NaN and silently discards the whole chart, so every
 * measurement is normalised to an interval: a plain number becomes [v, v].
 *
 * Returns { value, lo, hi } where `value` is the midpoint (what a single-number
 * display needs) — or null if there is no number in there at all.
 */
export function parseMeasurement(raw, unit = null) {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? { value: raw, lo: raw, hi: raw } : null;
  }
  const FRACTION = { '½': '.5', '¼': '.25', '¾': '.75' };
  let text = String(raw)
    .replace(/\s*([½¼¾])/g, (_, f) => FRACTION[f])
    // "38 1/2" is one number. Read apart it became the range 1 to 38.
    .replace(/(\d+)\s+(\d)\/(\d)(?!\d)/g, (m, a, b, c) => (Number(b) < Number(c) ? String(Number(a) + Number(b) / Number(c)) : m));
  // "38 in (96.5 cm)" states one measurement twice. Keep the unit asked for.
  if (/\bcms?\b|centimet/i.test(text) && /\bin(?:ch(?:es)?)?\b|["″”]/i.test(text)) {
    const want = unit === 'cm' ? /(\d+(?:\.\d+)?(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?)\s*(?:cms?\b|centimet)/i
      : /(\d+(?:\.\d+)?(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?)\s*(?:in(?:ch(?:es)?)?\b|["″”])/i;
    const m = text.match(want);
    if (!m) return null;
    text = m[1];
  }
  // A measurement is never negative: the hyphen in "32-34" is a range, not a
  // minus sign. Reading it as one stored that chest as (32 + -34) / 2 = -1.
  const vals = (text.match(/\d+(?:\.\d+)?|\.\d+/g) || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (!vals.length) return null;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  return { value: (lo + hi) / 2, lo, hi };
}

/**
 * The unit a shop names, as 'inch' or 'cm'; null when it names none. Asking
 * only "does it say inch" read "IN" and a blank unit as centimetres, which
 * turns a 38 inch chest into 15 inches.
 */
export function unitOf(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (/^(?:cms?|centimet(?:er|re)s?)\.?$/.test(s)) return 'cm';
  if (/^(?:in|ins|inch|inches|"|″|”)\.?$/.test(s)) return 'inch';
  if (/\bcms?\b|centimet/.test(s)) return 'cm';
  if (/inch/.test(s)) return 'inch';
  return null;
}
