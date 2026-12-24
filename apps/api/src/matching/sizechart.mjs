/**
 * Cross-platform size-chart comparison.
 *
 * Each source adapter publishes its chart in ONE canonical shape:
 *
 *   { imageUrl, dimensions:[axis…], units:['inch','cm'], rows,
 *     table:[{ size, brandSize, available, measurements:{ axis:{inch,cm} } }] }
 *
 * This module aligns those charts across Tata CLiQ / Myntra / Ajio and decides,
 * cell by cell, whether the platforms agree on the garment's measurements. A
 * disagreement here is a real merchandising defect — the same SKU listed with a
 * 41" chest on one platform and 40" on another means one of them will generate
 * returns — so the comparison is deliberately conservative:
 *
 *   1. MISSING ≠ MISMATCH. An axis or size one platform never published is
 *      'na' (grey), exactly as in the main report. Only two real numbers can
 *      disagree.
 *   2. UNIT ROUNDING IS NOT A MISMATCH. CLIQ stores centimetres and derives
 *      inches (97cm → 38.19"), Myntra publishes 38.0" flat. That 0.19" gap is
 *      an artefact of arithmetic, not a difference in the garment, so the
 *      match tolerance sits above it.
 *   3. BODY ≠ GARMENT. "To Fit Waist" is the wearer; "Waist" on a size chart is
 *      the cloth. Comparing the two invents a mismatch, so axes are compared
 *      only when their measurement basis agrees.
 *   4. IMPOSSIBLE ≠ DIFFERENT. A 380 inch chest is a typing slip. It is left
 *      out and named, never compared and never corrected by guessing.
 */

/** Inches. Below this, two values are the same measurement. */
const MATCH_TOLERANCE_IN = Number(process.env.SIZECHART_TOLERANCE_IN || 0.4);
/** Inches. At or above this, the gap is a hard flag rather than a caution. */
const MAJOR_TOLERANCE_IN = Number(process.env.SIZECHART_MAJOR_IN || 1.0);
const NOT_COMPARABLE_RATIO = 1.8;

const PLATFORM_ORDER = ['tatacliq', 'myntra', 'ajio'];
const PLATFORM_LABEL = { tatacliq: 'Tata CLiQ', myntra: 'Myntra', ajio: 'Ajio' };

/**
 * Axis synonyms — STRICT equivalents only.
 *
 * "Length" is intentionally NOT folded into "Front Length": on a kurta or a
 * dress those are different measurements, and silently equating them would
 * manufacture both false matches and false mismatches. Unmatched axes render
 * as "not published" instead.
 */
const AXIS_ALIASES = {
  Chest: ['chest', 'bust', 'chest width', 'bust width', 'chest size', 'bust size'],
  Waist: ['waist', 'waist width', 'waist size'],
  Hip: ['hip', 'hips', 'hip width', 'hip size'],
  Shoulder: ['shoulder', 'across shoulder', 'shoulder width', 'across shoulders'],
  'Front Length': ['front length', 'length front'],
  'Back Length': ['back length', 'length back'],
  Length: ['length', 'garment length', 'total length', 'full length'],
  'Sleeve Length': ['sleeve length', 'sleeve', 'sleeves length'],
  Inseam: ['inseam', 'inseam length', 'inside leg', 'inside leg length'],
  Outseam: ['outseam', 'outseam length', 'out seam', 'out seam length'],
  'Front Rise': ['front rise', 'rise front'],
  Thigh: ['thigh', 'thigh width'],
  'Leg Opening': ['leg opening', 'bottom hem', 'hem', 'bottom width'],
  Neck: ['neck', 'collar', 'neck size', 'collar size'],
  'Foot Length': ['foot length', 'footlength'],
  Cuff: ['cuff', 'cuff width'],
};

const AXIS_LOOKUP = new Map();
for (const [canonical, aliases] of Object.entries(AXIS_ALIASES)) {
  for (const a of aliases) AXIS_LOOKUP.set(a, canonical);
}

/** Display order — roughly top-of-garment to bottom, as size charts are drawn. */
const AXIS_ORDER = Object.keys(AXIS_ALIASES);

/**
 * What a measurement can be, in inches, babies' wear to 10XL, flat or around
 * the body. Wide on purpose: this catches a slipped decimal or a wrong unit,
 * not an unusual garment. Axes not listed get the last line.
 */
const POSSIBLE_IN = {
  Chest: [6, 90], Waist: [5, 90], Hip: [6, 95], Shoulder: [3, 36], 'Front Length': [4, 75], 'Back Length': [4, 75],
  Length: [3, 75], 'Sleeve Length': [1, 45], Inseam: [1, 50], Outseam: [4, 60], 'Front Rise': [2, 25], Thigh: [4, 60],
  'Leg Opening': [2, 80], Neck: [4, 40], 'Foot Length': [2.5, 15], Cuff: [1.5, 30],
};
export function isPossible(axis, inch) {
  const [lo, hi] = POSSIBLE_IN[axis] ?? [0.1, 130];
  return Number.isFinite(inch) && inch >= lo && inch <= hi;
}

// Size names and body weight ride in the same lists as the measurements on
// some charts. They are not lengths.
const NOT_A_MEASUREMENT = /^(?:(?:brand|universal|standard|indian?|uk|us|usa|eu|euro|european?|international|numeric|alpha)\s+size(?:\s+format)?|sizes?|age|weight|(?:to fit |body )?weight|(?:uk|us|eu|euro|ind))$/;

/**
 * "1. ACROSS SHOULDER" / "to fit waist" / "Chest (in)" → { axis, basis }.
 *
 * `basis` is 'body' for "to fit …" phrasing (CLIQ's marker for a wearer
 * measurement) and 'garment' otherwise, unless the adapter already said.
 * null for a column that is not a length at all.
 */
export function canonicalAxis(raw, basisHint = null) {
  let cleaned = String(raw || '')
    .replace(/^\s*\d+\s*[.)]\s*/, '')       // ordinal prefix: "1. CHEST"
    .replace(/[([]\s*(?:in\s+)?(?:in|ins|inch|inches|cm|cms|centimet(?:er|re)s?|["″”])\.?\s*[)\]]/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/(?:\s+in)?\s+(?:inch|inches|cm|cms)$/, '');
  if (!cleaned || NOT_A_MEASUREMENT.test(cleaned)) return null;
  let said = null;
  const says = cleaned.match(/^(to fit|body|garment)\s+(.+)$/) || cleaned.match(/^(.+?)\s*\(\s*(to fit|body|garment)\s*\)$/);
  if (says) {
    const [a, b] = /^(?:to fit|body|garment)$/.test(says[1]) ? [says[1], says[2]] : [says[2], says[1]];
    // "Body length" on a T-shirt chart is how long the shirt is.
    said = a === 'garment' || (a === 'body' && b === 'length') ? 'garment' : 'body';
    cleaned = b;
  }
  if (NOT_A_MEASUREMENT.test(cleaned)) return null;
  const basis = basisHint || said || 'garment';
  const axis = AXIS_LOOKUP.get(cleaned) || null;
  if (axis) return { axis, basis };
  // Unknown axis: keep it, title-cased, so it still shows in the table. It
  // simply will not align with anything unless the other platform spells it
  // identically.
  return { axis: cleaned.replace(/\b[a-z]/g, (m) => m.toUpperCase()), basis };
}

const SIZE_WORDS = { SMALL: 'S', MEDIUM: 'M', LARGE: 'L', EXTRASMALL: 'XS', EXTRALARGE: 'XL', XLARGE: 'XL', XSMALL: 'XS', XXLARGE: '2XL', XXSMALL: 'XXS' };

/**
 * Size labels across platforms: "XXL" here, "2XL" there, " xl " somewhere else.
 * Numeric sizes (28, 32, 40) pass through untouched.
 */
export function canonicalSize(raw) {
  let s = String(raw ?? '').trim().toUpperCase().replace(/^SIZE\s*[:-]?\s*/, '').replace(/\s+/g, '');
  if (!s) return null;
  if (/^(FREE|FREESIZE|ONESIZE|OS|ONE)$/.test(s)) return 'FREE';
  s = SIZE_WORDS[s.replace(/-/g, '')] ?? s;
  // Children: "3-4 Years", "3-4Y", "3Y-4Y", "3 - 4 YRS" are one size.
  const age = s.match(/^(\d+)(?:Y|YRS?|YEARS?|M|MTHS?|MONTHS?)?(?:-|–|TO)(\d+)(Y|YRS?|YEARS?|M|MTHS?|MONTHS?)$/);
  if (age) return `${age[1]}-${age[2]}${age[3][0]}`;
  const one = s.match(/^(\d+)(YRS?|YEARS?|MTHS?|MONTHS?)$/);
  if (one) return `${one[1]}${one[2][0]}`;
  // XXL ⇄ 2XL, XXXL ⇄ 3XL, … — normalise onto the numeric form.
  const repeated = s.match(/^(X{2,})L$/);
  if (repeated) return `${repeated[1].length}XL`;
  const numeric = s.match(/^(\d+)XL$/);
  if (numeric) return Number(numeric[1]) === 1 ? 'XL' : `${Number(numeric[1])}XL`;
  if (/^X{3,}S$/.test(s)) return `${s.length - 1}XS`;
  // Indian footwear is sized in UK numbers, so "UK 7" and "7" are one size.
  if (/^UK\d+(?:\.\d+)?$/.test(s)) s = s.slice(2);
  if (/^\d+\.0+$/.test(s)) return String(Number(s));
  return s;
}

/** "M (38)", "38/M", "M-38": the two names such a label carries; [] for a plain one. */
function pairedSizes(raw) {
  const s = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const m = s.match(/^([A-Z0-9]+)(?:\/|-|\()([A-Z0-9]+)\)?$/);
  if (!m) return [];
  const alpha = (x) => /^(?:\d*X*S|M|\d*X*L)$/.test(x) && /[SML]$/.test(x), num = (x) => /^\d{2,3}$/.test(x);
  if (!((alpha(m[1]) && num(m[2])) || (num(m[1]) && alpha(m[2])))) return [];
  return [canonicalSize(m[1]), canonicalSize(m[2])];
}

/** Sort key so S < M < L < XL < 2XL, and numeric sizes sort numerically. */
const ALPHA_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL'];
function sizeRank(size) {
  const i = ALPHA_ORDER.indexOf(size);
  if (i >= 0) return i;
  const nx = size.match(/^(\d+)XL$/);
  if (nx) return ALPHA_ORDER.length + Number(nx[1]);
  if (/^\d+XS$/.test(size)) return -Number(size.match(/^\d+/)[0]);
  const age = size.match(/^(\d+)(?:-\d+)?([YM])$/);
  if (age) return 500 + Number(age[1]) * (age[2] === 'Y' ? 12 : 1);
  const num = Number(size);
  if (Number.isFinite(num)) return 1000 + num;
  return 2000;
}

export const sizeOrder = (a, b) => sizeRank(a) - sizeRank(b) || a.localeCompare(b);
export const axisOrder = (axis) => { const i = AXIS_ORDER.indexOf(axis); return i < 0 ? 999 : i; };

/**
 * Both units where possible: CLIQ ships both, Myntra ships inches only.
 *
 * A measurement is an INTERVAL, not a point — plenty of CLIQ charts publish
 * "36 - 38" and Myntra ships minValue/maxValue. A point is simply [v, v]. The
 * interval is what the verdict is computed on; `inch`/`cm` remain the midpoint
 * so anything that just wants a number still works.
 */
// Charts saved before parseMeasurement stopped reading a range's hyphen as a
// minus sign hold "32-34" as the interval [-34, 32]. Both numbers are there:
// read it back as the range it was. One saved with an unset end holds [0, 38],
// which would agree with anything smaller: that is the point 38.
const healRange = (r) => (Array.isArray(r) && r[0] < 0 && r[1] >= 0 ? [Math.min(r[1], -r[0]), Math.max(r[1], -r[0])]
  : Array.isArray(r) && r[0] === 0 && r[1] > 0 ? [r[1], r[1]] : r);
const mid = (r) => (r[0] + r[1]) / 2;

function toBothUnits(saved) {
  if (!saved) return null;
  const m = { ...saved, inchRange: healRange(saved.inchRange), cmRange: healRange(saved.cmRange) };
  if (m.inchRange !== saved.inchRange) m.inch = mid(m.inchRange);
  if (m.cmRange !== saved.cmRange) m.cm = mid(m.cmRange);
  const inch = Number.isFinite(m.inch) ? m.inch : Number.isFinite(m.cm) ? m.cm / 2.54 : null;
  const cm = Number.isFinite(m.cm) ? m.cm : Number.isFinite(m.inch) ? m.inch * 2.54 : null;
  if (inch == null && cm == null) return null;
  const inchRange =
    m.inchRange ? m.inchRange
    : m.cmRange ? m.cmRange.map((v) => v / 2.54)
    : [inch, inch];
  const cmRange =
    m.cmRange ? m.cmRange
    : m.inchRange ? m.inchRange.map((v) => v * 2.54)
    : [cm, cm];
  return { inch, cm, inchRange, cmRange };
}

/**
 * One published value, checked. A shop that prints both units can print them
 * so they disagree (the inch figure repeated in the centimetre column). When
 * only one of the two is possible, that one is the measurement; when both are,
 * nobody can say which is right, so neither is used.
 */
function readValue(axis, saved) {
  let v = toBothUnits(saved);
  if (!v) return { v: null };
  const both = Number.isFinite(saved.inch) && Number.isFinite(saved.cm);
  if (both && Math.abs(v.inch * 2.54 - v.cm) > Math.max(1.5, v.cm * 0.04)) {
    const inchOk = isPossible(axis, v.inch), cmOk = isPossible(axis, v.cm / 2.54);
    if (inchOk === cmOk) return { v: null, problem: 'gives inches and centimetres that disagree' };
    v = toBothUnits(inchOk ? { inch: saved.inch, inchRange: saved.inchRange } : { cm: saved.cm, cmRange: saved.cmRange });
  }
  if (!v.inchRange.every((x) => isPossible(axis, x))) return { v: null, problem: `gives an impossible value (${round(v.inch)}")` };
  return { v };
}

const round = (v, dp = 2) => (v == null ? null : Math.round(v * 10 ** dp) / 10 ** dp);

/**
 * One platform's chart as rows, each carrying the names its size goes by, plus
 * the axis metadata encountered. Which name lines up with the other charts is
 * decided for the chart as a whole, in alignSizes().
 */
export function readChart(guide, platform) {
  const rows = [];
  const axes = new Map(); // axisKey → { key, axis, basis }
  const problems = [];
  for (const row of guide?.table || []) {
    const label = canonicalSize(row?.size);
    if (!label) continue;
    const [p1, p2] = pairedSizes(row.size);
    const names = {
      label,
      brand: canonicalSize(row.brandSize),
      first: p1 ?? null,
      second: p2 ?? null,
      uk: canonicalSize(row.scales?.uk),
    };
    const m = {};
    for (const [rawAxis, value] of Object.entries(row.measurements || {})) {
      const c = canonicalAxis(rawAxis, row.basis?.[rawAxis] ?? null);
      if (!c) continue;
      const key = `${c.axis}|${c.basis}`;
      const { v, problem } = readValue(c.axis, value);
      if (problem) problems.push(`${PLATFORM_LABEL[platform]} ${problem} for ${c.axis.toLowerCase()} in ${row.size}, so it is left out.`);
      if (!v) continue;
      axes.set(key, { key, axis: c.axis, basis: c.basis });
      if (m[key] == null) m[key] = v;
    }
    rows.push({ names, label: row.size, brandSize: row.brandSize ?? null, available: row.available ?? null, scales: row.scales ?? null, m });
  }
  return { rows, axes, problems };
}

const NAME_KINDS = ['label', 'brand', 'first', 'second', 'uk'];
/**
 * Pick, for a WHOLE chart, the size name that lines up with the sizes already
 * on the table: Myntra lists a brand's "40" as "M", and matching on its own
 * label alone put the same shirt on two rows, each "only on" one site. The
 * chart's own label wins a tie. Never decided row by row: a chart speaks one
 * size language.
 */
function alignSizes(rows, known) {
  let best = { kind: 'label', hits: -1 };
  for (const kind of NAME_KINDS) {
    const names = rows.map((r) => r.names[kind]);
    // A name that is missing somewhere, or shared by two rows, cannot name the
    // sizes of this chart.
    if (kind !== 'label' && (names.some((n) => !n) || new Set(names).size !== names.length)) continue;
    const hits = known ? names.filter((n) => known.has(n)).length : 0;
    if (hits > best.hits) best = { kind, hits };
  }
  const bySize = new Map();
  for (const r of rows) {
    const size = r.names[best.kind];
    const have = bySize.get(size);
    // A duplicated size row (CLIQ lists XXL and 2XL separately) keeps the
    // first value — they carry identical measurements in practice, and
    // averaging two "authoritative" numbers would be worse than picking one.
    if (have) { for (const [k, v] of Object.entries(r.m)) if (have.m[k] == null) have.m[k] = v; }
    else bySize.set(size, { ...r, m: { ...r.m } });
  }
  return { bySize, kind: best.kind };
}

/** Why two numbers for one measurement are too far apart to be the same kind of number. */
function gapReason(ratio) {
  if (ratio >= 1.85 && ratio <= 2.15) return 'half_measure';
  if (ratio >= 2.35 && ratio <= 2.75) return 'unit_label';
  return 'method';
}

/** One cell's verdict across the platforms that published a value for it. */
function judgeCell(values) {
  let present = Object.entries(values).filter(([, v]) => v && Number.isFinite(v.inch));
  if (present.length === 0) return { status: 'na', delta: null, severity: null };
  if (present.length === 1) return { status: 'single', delta: null, severity: null };

  // Twice or more apart is not a sizing difference: one side published a half
  // (flat) measure, or centimetres labelled as inches (a 38 cm waist read as
  // 38 in). Calling that a "major difference" would cry wolf. With three
  // charts, one like that must not stop the other two from being compared.
  const near = (a, b) => Math.max(a.inch, b.inch) / Math.min(a.inch, b.inch) <= NOT_COMPARABLE_RATIO;
  let setAside = null;
  if (present.some(([, a]) => present.some(([, b]) => !near(a, b)))) {
    const groups = present.map(([, a]) => present.filter(([, b]) => near(a, b)));
    const group = groups.reduce((a, b) => (b.length > a.length ? b : a));
    const ref = group[0][1];
    const outside = present.filter(([p]) => !group.some(([q]) => q === p));
    setAside = Object.fromEntries(outside.map(([p, v]) => [p, gapReason(Math.max(v.inch, ref.inch) / Math.min(v.inch, ref.inch))]));
    if (group.length < 2) {
      return { status: 'incomparable', delta: null, severity: null, reason: Object.values(setAside)[0] };
    }
    present = group;
  }
  const extra = setAside ? { setAside } : {};

  // Interval arithmetic: the gap is the distance between the two intervals,
  // and is ZERO when they overlap. A CLIQ "36 - 38" chest and a Myntra flat 38"
  // describe the same garment — scoring that as a 1" mismatch would flag every
  // range-published chart in the catalog.
  const spans = present.map(([p, v]) => [p, v.inchRange ?? [v.inch, v.inch]]);
  const low = spans.reduce((a, b) => (b[1][1] < a[1][1] ? b : a));   // ends lowest
  const high = spans.reduce((a, b) => (b[1][0] > a[1][0] ? b : a));  // starts highest
  const delta = Math.max(0, high[1][0] - low[1][1]);

  if (delta <= MATCH_TOLERANCE_IN) return { status: 'match', delta: round(delta), severity: null, ...extra };
  return {
    status: 'mismatch',
    delta: round(delta),
    severity: delta >= MAJOR_TOLERANCE_IN ? 'major' : 'minor',
    // Who sits at each end — the report says "Myntra runs 1.0" smaller", which
    // is the sentence a merchandiser can act on.
    low: low[0],
    high: high[0],
    ...extra,
  };
}

const GAP_TEXT = {
  half_measure: 'one side looks measured flat (half the way round)',
  unit_label: 'one side looks like centimetres labelled as inches',
  method: 'the numbers are too far apart to be the same kind of measurement',
};
/** A value as its shop printed it: a range stays a range. */
export const sizeChartText = (v) => (!v ? null : v.inchRange && v.inchRange[0] !== v.inchRange[1] ? `${v.inchRange[0]}–${v.inchRange[1]}` : `${v.inch}`);
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/**
 * Compare the size charts of every platform in `charts`.
 *
 * `charts` is { tatacliq: {guide, status}, myntra: {...}, ajio: {...} } where a
 * missing/blocked platform still appears, carrying the REASON it has no chart —
 * "Ajio blocked" and "Ajio publishes no chart" are different facts and the
 * report must not blur them. `source` says where a guide came from when that
 * is not simply the shop's own page (matching/chart-store.mjs).
 *
 * Returns null when fewer than one chart exists at all, so the caller can omit
 * the section entirely rather than render an empty table.
 */
export function compareSizeCharts(charts = {}) {
  const indexed = {};
  const axisMeta = new Map();
  const platforms = [];
  const unavailable = {};
  const sources = {};
  const problems = [];
  const notes = [];
  let known = null; // sizes already on the table

  for (const p of PLATFORM_ORDER) {
    const entry = charts[p];
    const guide = entry?.guide ?? null;
    if (!guide?.table?.length) {
      unavailable[p] = entry?.reason || (entry?.guide ? 'no_table' : 'not_published');
      continue;
    }
    const { rows, axes, problems: found } = readChart(guide, p);
    problems.push(...found);
    if (!rows.length || !axes.size) {
      unavailable[p] = 'no_table';
      continue;
    }
    const { bySize, kind } = alignSizes(rows, known);
    if (kind === 'brand' || kind === 'uk') {
      notes.push(`${PLATFORM_LABEL[p]} sizes are lined up by ${kind === 'uk' ? 'their UK size' : "the brand's own size"}, not by ${PLATFORM_LABEL[p]}'s label.`);
    }
    known = new Set([...(known ?? []), ...bySize.keys()]);
    indexed[p] = { bySize, axes, imageUrl: guide.imageUrl ?? null };
    sources[p] = entry.source ?? { via: 'page', shared: false };
    platforms.push(p);
    for (const [k, meta] of axes) if (!axisMeta.has(k)) axisMeta.set(k, meta);
  }

  if (!platforms.length) return null;

  // Axis columns, in garment order; unknown axes trail alphabetically.
  const allAxes = [...axisMeta.values()].sort((a, b) => {
    const ai = AXIS_ORDER.indexOf(a.axis);
    const bi = AXIS_ORDER.indexOf(b.axis);
    return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi) || a.axis.localeCompare(b.axis) || a.basis.localeCompare(b.basis);
  }).map((a) => ({
    ...a,
    // "Waist (to fit)" makes the body-vs-garment distinction visible instead of
    // leaving two same-named columns looking like a bug.
    label: a.basis === 'body' ? `${a.axis} (to fit)` : a.axis,
  }));

  // The same measurement on both sides, one of the body and one of the cloth:
  // say why the two columns are not compared.
  for (const axis of new Set(allAxes.map((a) => a.axis))) {
    const on = (basis) => platforms.filter((p) => indexed[p].axes.has(`${axis}|${basis}`));
    const body = on('body'), garment = on('garment');
    if (body.length && garment.length && !body.some((p) => garment.includes(p)) && body.length + garment.length === platforms.length) {
      notes.push(`${axis} is not compared: ${list(body.map((p) => PLATFORM_LABEL[p]))} ${body.length > 1 ? 'give' : 'gives'} the body, ${list(garment.map((p) => PLATFORM_LABEL[p]))} the garment.`);
    }
  }

  const allSizeKeys = [...new Set(platforms.flatMap((p) => [...indexed[p].bySize.keys()]))]
    .sort((a, b) => sizeRank(a) - sizeRank(b) || a.localeCompare(b));

  /**
   * EVERY axis and EVERY size from EVERY platform is shown.
   *
   * An earlier revision scoped the table to what the CLIQ anchor publishes, on
   * the grounds that a CLIQ-less column can never produce a comparison. That is
   * true but not what the report is for: a measurement only Myntra or Ajio
   * publishes is itself a finding — it is content CLIQ could add — and hiding
   * it made the report answer a narrower question than the merchandiser asked.
   * Cells with no value on a platform stay grey, never red.
   */
  const axes = allAxes;
  const sizeKeys = allSizeKeys;

  const rows = [];
  const flags = [];
  const apart = new Map(); // axis label + reason → count of cells set aside
  let compared = 0, matched = 0, minor = 0, major = 0;

  for (const size of sizeKeys) {
    const present = platforms.filter((p) => indexed[p].bySize.has(size));
    const cells = {};
    for (const axis of axes) {
      const values = {};
      for (const p of platforms) {
        const v = indexed[p].bySize.get(size)?.m?.[axis.key] ?? null;
        // Ranges are carried through to the cell so the verdict is computed on
        // the interval and the UI can render "36 - 38" rather than a midpoint
        // the platform never published.
        const isRange = v && v.inchRange && v.inchRange[0] !== v.inchRange[1];
        values[p] = v
          ? {
              inch: round(v.inch),
              cm: round(v.cm, 1),
              ...(isRange
                ? {
                    inchRange: v.inchRange.map((x) => round(x)),
                    cmRange: v.cmRange.map((x) => round(x, 1)),
                  }
                : {}),
            }
          : null;
      }
      const verdict = judgeCell(values);
      if (verdict.status === 'match') { compared++; matched++; }
      else if (verdict.status === 'mismatch') {
        compared++;
        if (verdict.severity === 'major') major++; else minor++;
        flags.push({
          size,
          axis: axis.label,
          delta: verdict.delta,
          severity: verdict.severity,
          low: verdict.low,
          high: verdict.high,
          text:
            `${PLATFORM_LABEL[verdict.high]} lists ${size} ${axis.label.toLowerCase()} at ` +
            `${sizeChartText(values[verdict.high])}" vs ${PLATFORM_LABEL[verdict.low]} ${sizeChartText(values[verdict.low])}" ` +
            `— ${verdict.delta}" apart.`,
        });
      }
      const why = verdict.reason ?? Object.values(verdict.setAside ?? {})[0];
      if (why) apart.set(`${axis.label}|${why}`, (apart.get(`${axis.label}|${why}`) ?? 0) + 1);
      cells[axis.key] = { values, ...verdict };
    }
    rows.push({
      size,
      labels: Object.fromEntries(platforms.map((p) => [p, indexed[p].bySize.get(size)?.label ?? null])),
      brandSizes: Object.fromEntries(platforms.map((p) => [p, indexed[p].bySize.get(size)?.brandSize ?? null])),
      available: Object.fromEntries(platforms.map((p) => [p, indexed[p].bySize.get(size)?.available ?? null])),
      // Footwear only: { uk, us, euro } as each platform labels this shoe.
      scales: Object.fromEntries(platforms.map((p) => [p, indexed[p].bySize.get(size)?.scales ?? null])),
      // A size only one platform sells is a catalog gap, not a measurement
      // mismatch, and is reported as such.
      onlyOn: present.length === 1 && platforms.length > 1 ? present[0] : null,
      cells,
    });
  }
  for (const [k, n] of apart) {
    const [label, why] = k.split('|');
    notes.push(`${label}: ${n} value${n > 1 ? 's' : ''} not compared, because ${GAP_TEXT[why]}.`);
  }

  flags.sort((a, b) => (b.severity === 'major' ? 1 : 0) - (a.severity === 'major' ? 1 : 0) || b.delta - a.delta);

  const verdict =
    platforms.length < 2 ? 'single_source'
    : major ? 'mismatch'
    : minor ? 'minor_variance'
    : compared ? 'consistent'
    : 'not_comparable';

  // The one sentence to read first.
  const n = major + minor;
  const headline =
    verdict === 'single_source' ? `Only ${PLATFORM_LABEL[platforms[0]]} has a size chart to read.`
    : verdict === 'not_comparable' ? 'The charts share no measurement that can be compared.'
    : n ? `${n} of ${compared} measurements ${n > 1 ? 'differ' : 'differs'}. The largest gap is ${flags.reduce((a, b) => (b.delta > a.delta ? b : a)).delta}", ${flags.reduce((a, b) => (b.delta > a.delta ? b : a)).axis.toLowerCase()} in ${flags.reduce((a, b) => (b.delta > a.delta ? b : a)).size}.`
    : `All ${compared} shared measurements agree.`;

  return {
    platforms,
    unavailable,
    sources,
    axes,
    unit: 'inch',
    tolerance: { matchIn: MATCH_TOLERANCE_IN, majorIn: MAJOR_TOLERANCE_IN },
    images: Object.fromEntries(platforms.map((p) => [p, indexed[p].imageUrl])),
    rows,
    flags,
    problems,
    summary: {
      comparedCells: compared,
      matched,
      minor,
      major,
      sizesOnlyOnOnePlatform: rows.filter((r) => r.onlyOn).map((r) => ({ size: r.size, platform: r.onlyOn })),
      verdict,
      headline,
      notes,
    },
  };
}

export { PLATFORM_LABEL as SIZECHART_PLATFORM_LABEL };
