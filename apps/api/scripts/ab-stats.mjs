// Statistics over a joined A/B set (scripts/ab-join.mjs output). Pure: returns
// numbers, prints nothing — ab-report writes them to Excel and the console.
export const FOUND = ['verified', 'human'];
const q = (v, p) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null; };
export const dist = (v) => ({ n: v.length, min: q(v, 0), p10: q(v, 0.1), p50: q(v, 0.5), p90: q(v, 0.9), max: q(v, 1) });

/** Accuracy for one leg over a row subset and platform list. */
export function accuracy(rows, leg, ks = ['myntra', 'ajio']) {
  const s = { exists: 0, auto: 0, reviewDitto: 0, verified: 0, verifiedDitto: 0, verifiedWrong: 0, verifiedUnsure: 0, verifiedUnlabelled: 0,
    review: 0, reviewLookalike: 0, reviewUnsure: 0, reviewUnlabelled: 0, missed: 0, missedAs: {}, falseAlarmFree: 0 };
  for (const r of rows) for (const k of ks) {
    const m = r.legs[leg][k]; const ex = r[`${k}DittoExists`];
    if (ex) s.exists++;
    if (FOUND.includes(m.level)) {
      s.verified++;
      if (m.truth === 'ditto') { s.verifiedDitto++; s.auto++; } else if (m.truth === 'wrong') s.verifiedWrong++; else if (m.truth === 'unsure') s.verifiedUnsure++; else s.verifiedUnlabelled++;
    } else if (m.level === 'review') {
      s.review++;
      if (m.truth === 'ditto') s.reviewDitto++; else if (m.truth === 'wrong') s.reviewLookalike++; else if (m.truth === 'unsure') s.reviewUnsure++; else s.reviewUnlabelled++;
    }
    if (ex && !(FOUND.includes(m.level) && m.truth === 'ditto')) {
      s.missed++;
      const why = m.level === 'review' ? (m.truth === 'ditto' ? 'in review (right listing)' : 'in review (wrong listing)')
        : FOUND.includes(m.level) ? 'verified a different listing' : `not found (${m.outcome || 'no candidate'})`;
      s.missedAs[why] = (s.missedAs[why] || 0) + 1;
    }
  }
  s.withReview = s.auto + s.reviewDitto;
  s.recallAuto = s.exists ? s.auto / s.exists : null;
  s.recallWithReview = s.exists ? s.withReview / s.exists : null;
  const lab = s.verifiedDitto + s.verifiedWrong;
  s.precision = lab ? s.verifiedDitto / lab : null;
  s.reviewPrecision = s.review ? s.reviewDitto / s.review : null;
  return s;
}

/** Products-level coverage: ditto on at least one / both platforms. */
export function coverage(rows, leg) {
  const hit = (r, k) => FOUND.includes(r.legs[leg][k].level) && r.legs[leg][k].truth === 'ditto';
  return {
    products: rows.length,
    existsAny: rows.filter((r) => r.myntraDittoExists || r.ajioDittoExists).length,
    existsBoth: rows.filter((r) => r.myntraDittoExists && r.ajioDittoExists).length,
    foundAny: rows.filter((r) => hit(r, 'myntra') || hit(r, 'ajio')).length,
    foundBoth: rows.filter((r) => hit(r, 'myntra') && hit(r, 'ajio')).length,
    existsAnyFoundAny: rows.filter((r) => (r.myntraDittoExists || r.ajioDittoExists) && (hit(r, 'myntra') || hit(r, 'ajio'))).length,
  };
}

/** Score distributions by (level, truth) — where the threshold bites. */
export function scores(rows, leg) {
  const b = {};
  for (const r of rows) for (const k of ['myntra', 'ajio']) {
    const m = r.legs[leg][k]; if (m.score == null || !['verified', 'human', 'review'].includes(m.level)) continue;
    const key = `${FOUND.includes(m.level) ? 'verified' : 'review'} / ${m.truth || 'unlabelled'}`;
    (b[key] ??= []).push(m.score);
  }
  return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, dist(v)]));
}

export function vias(rows, leg) {
  const v = {};
  for (const r of rows) for (const k of ['myntra', 'ajio']) { const m = r.legs[leg][k]; if (FOUND.includes(m.level) && m.truth === 'ditto') v[m.via || 'garment'] = (v[m.via || 'garment'] || 0) + 1; }
  return v;
}

/** Pair transitions between two legs. */
export function transitions(rows, a, b) {
  const good = (m) => FOUND.includes(m.level) && m.truth === 'ditto';
  const out = [];
  for (const r of rows) for (const k of ['myntra', 'ajio']) {
    const x = r.legs[a][k], y = r.legs[b][k];
    if (x.level === y.level && x.url === y.url) continue;
    const tag = good(x) && !good(y) ? 'LOST' : !good(x) && good(y) ? 'GAINED'
      : x.truth === 'wrong' && FOUND.includes(x.level) && !FOUND.includes(y.level) ? 'FIXED WRONG'
      : y.truth === 'wrong' && FOUND.includes(y.level) ? 'NEW WRONG' : 'changed';
    out.push({ tag, r, k, x, y });
  }
  return out;
}
