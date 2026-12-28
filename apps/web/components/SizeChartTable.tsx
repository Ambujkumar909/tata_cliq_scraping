'use client';
/**
 * The size charts of the three shops against each other.
 *
 * One measurement is read at a time: each size is a line, and each shop's mark
 * stands where its number falls. Marks in one column agree; marks apart are
 * joined by a coloured stretch. The whole chart follows as a table.
 *
 * Only two real numbers can disagree. A value a shop does not publish is shown
 * as missing, never as a difference.
 */
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Info } from 'lucide-react';
import type { Platform, SizeChartCell, SizeChartComparison, SizeChartRow, SizeMeasurement } from '@/lib/types';
import { SHOP, SHOPS } from '@/lib/price';
import { chartReason, plain } from '@/lib/messages';
import { canDo, useMe } from '@/lib/me';
import { GarmentFigure } from './GarmentFigure';
import { Segments, ShopMark } from './ui';

type Unit = 'inch' | 'cm';
const DOT: Record<Platform, string> = { tatacliq: 'bg-cliq', myntra: 'bg-myntra', ajio: 'bg-ajio' };
// Each shop keeps its own lane, so marks in a straight column agree and none hides another.
const LANE: Record<Platform, number> = { tatacliq: 0, myntra: 10, ajio: 20 };
const SEVERITY = { major: { chip: 'bg-warn text-surface', bar: 'bg-warn', cell: 'bg-warn text-surface' }, minor: { chip: 'tone-warn', bar: 'bg-warn', cell: 'bg-warn-bg text-warn' } };

const show = (n: number, unit: Unit) => String(Number(n.toFixed(unit === 'inch' ? 2 : 1)));
const span = (v: SizeMeasurement | null | undefined, unit: Unit): [number, number] | null => {
  const r = unit === 'inch' ? v?.inchRange : v?.cmRange, n = unit === 'inch' ? v?.inch : v?.cm;
  return r ? [r[0], r[1]] : n == null ? null : [n, n];
};
/** A value as the shop printed it: a range stays a range. */
const text = (v: SizeMeasurement | null | undefined, unit: Unit) => {
  const s = span(v, unit);
  return s ? (s[0] === s[1] ? show(s[0], unit) : `${show(s[0], unit)} to ${show(s[1], unit)}`) : null;
};
const gap = (inches: number, unit: Unit) => `${show(unit === 'inch' ? inches : inches * 2.54, unit)} ${unit === 'inch' ? 'in' : 'cm'}`;
const on = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : null);

function sizeNote(row: SizeChartRow, platforms: Platform[]) {
  const have = platforms.filter((p) => row.labels[p] != null);
  const brand = have.map((p) => row.brandSizes[p]).find((b) => b && b !== row.size);
  const scale = have.map((p) => row.scales?.[p]).find(Boolean);
  const out = have.filter((p) => row.available[p] === false);
  return [
    brand && `Brand size ${brand}`, scale?.us && `US ${scale.us}`, scale?.euro && `EU ${scale.euro}`,
    row.onlyOn && platforms.length > 1 && `Only on ${SHOP[row.onlyOn].name}`,
    out.length > 0 && `Sold out on ${out.map((p) => SHOP[p].short).join(' and ')}`,
  ].filter(Boolean).join(' · ');
}

/** One size: where each shop's number falls, the numbers, and how far apart they are. */
function Line({ row, cell, platforms, unit, lo, hi }: { row: SizeChartRow; cell?: SizeChartCell; platforms: Platform[]; unit: Unit; lo: number; hi: number }) {
  const at = (n: number) => `${((n - lo) / (hi - lo || 1)) * 100}%`;
  const marks = platforms.flatMap((p) => { const s = span(cell?.values[p], unit); return s ? [{ p, s, mid: (s[0] + s[1]) / 2 }] : []; });
  const tone = cell?.status === 'mismatch' && cell.severity ? SEVERITY[cell.severity] : null;
  const low = marks.find((m) => m.p === cell?.low), high = marks.find((m) => m.p === cell?.high);
  const note = sizeNote(row, platforms);
  return (
    <tr className="grid grid-cols-6 items-center border-t border-line py-4 md:table-row md:py-0">
      <th scope="row" className="col-span-4 text-left font-normal md:table-cell md:py-4 md:pr-4 md:align-middle">
        <span className="block text-[18px] font-bold leading-tight">{row.size}</span>
        {note && <span className="block text-[13px] leading-snug text-mute">{note}</span>}
      </th>
      <td className="col-span-2 self-start text-right md:hidden"><Result cell={cell} unit={unit} count={marks.length} /></td>
      <td className="col-span-6 pt-4 md:table-cell md:px-4 md:pt-0 md:align-middle" aria-hidden>
        <span className="relative mx-2 block h-[30px]">
          <span className="absolute inset-x-[-8px] top-[14px] h-[2px] rounded bg-line" />
          {tone && low && high && <span className={`absolute top-[12px] h-[6px] rounded ${tone.bar}`} style={{ left: at(low.s[1]), width: `calc(${at(high.s[0])} - ${at(low.s[1])})` }} />}
          {marks.filter((m) => m.s[0] !== m.s[1]).map((m) => <span key={`${m.p}r`} className={`absolute h-1 rounded opacity-40 ${DOT[m.p]}`} style={{ top: LANE[m.p] + 3, left: at(m.s[0]), width: `calc(${at(m.s[1])} - ${at(m.s[0])})` }} />)}
          {marks.map((m) => <span key={m.p} className={`absolute -ml-[5px] h-2.5 w-2.5 rounded-full ring-2 ring-surface ${DOT[m.p]}`} style={{ top: LANE[m.p], left: at(m.mid) }} />)}
        </span>
      </td>
      {platforms.map((p) => {
        const t = text(cell?.values[p], unit), far = tone && (p === cell?.low || p === cell?.high);
        return (
          <td key={p} className="col-span-2 flex items-center gap-2 pt-3 md:table-cell md:pt-0 md:text-right md:align-middle">
            <span className="md:hidden"><ShopMark shop={p} /><span className="sr">{SHOP[p].name}</span></span>
            <span className={`num text-[16px] ${t == null ? 'text-[14px] text-mute' : far ? 'font-bold' : ''}`}>{t ?? 'None'}</span>
          </td>
        );
      })}
      <td className="hidden text-right align-middle md:table-cell md:py-4 md:pl-3"><Result cell={cell} unit={unit} count={marks.length} /></td>
    </tr>
  );
}

function Result({ cell, unit, count }: { cell?: SizeChartCell; unit: Unit; count: number }) {
  if (cell?.status === 'mismatch' && cell.severity) return <span className={`chip num ${SEVERITY[cell.severity].chip}`}>{gap(cell.delta ?? 0, unit)} apart</span>;
  if (cell?.status === 'match') return <span className="text-[14px] font-semibold text-soft">Agree</span>;
  if (cell?.status === 'incomparable') return <span className="text-[14px] text-soft">Measured differently</span>;
  return <span className="text-[14px] text-mute">{count === 1 ? 'One shop only' : 'No data'}</span>;
}

/** Where each chart came from, or why there is none. */
function Source({ shop, chart, readAt, canAdd }: { shop: Platform; chart: SizeChartComparison; readAt?: string | null; canAdd: boolean }) {
  const s = chart.sources?.[shop], reason = chart.unavailable[shop], has = chart.platforms.includes(shop);
  if (!has && !reason) return null;
  const date = on(s?.at ?? readAt);
  return (
    <li className="flex gap-3">
      <ShopMark shop={shop} large />
      <div className="min-w-0 text-[14px] leading-snug">
        <p className="text-[15px] font-semibold">{SHOP[shop].name}</p>
        {!has ? (
          <>
            <p className="text-soft">No chart: {chartReason(reason)}.</p>
            {canAdd && (reason === 'needs_chart' || reason === 'charts_conflict') && <Link href="/size-charts" className="no-print inline-flex min-h-[44px] items-center font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">{reason === 'needs_chart' ? 'Add the chart' : 'Settle the charts'}</Link>}
          </>
        ) : (
          <>
            <p className="text-soft">
              {s?.via === 'pasted' ? `Copied from the ${SHOP[shop].name} page` : s?.via === 'brand_file' ? 'From the brand’s own file' : 'Read from the product page'}
              {s?.via !== 'page' && s?.addedBy ? ` by ${s.addedBy}` : ''}{date ? `, ${date}` : ''}.
              {s?.shared ? ' It is the chart for this brand, category and fit, copied from another product.' : ''}
            </p>
            {s?.url && <a href={s.url} target="_blank" rel="noreferrer" className="no-print inline-flex min-h-[44px] items-center gap-1 font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">See the source<ExternalLink size={13} aria-hidden /></a>}
          </>
        )}
      </div>
    </li>
  );
}

export default function SizeChartTable({ chart, readAt }: { chart: SizeChartComparison; readAt?: string | null }) {
  const me = useMe();
  const [unit, setUnit] = useState<Unit>('inch');
  const { platforms, axes, rows, summary } = chart;

  // How many sizes differ, per measurement. The reader starts where most do.
  const counts = useMemo(() => Object.fromEntries(axes.map((a) => {
    const cells = rows.map((r) => r.cells[a.key]);
    return [a.key, { differ: cells.filter((c) => c?.status === 'mismatch').length, shared: cells.filter((c) => c?.status === 'match' || c?.status === 'mismatch').length }];
  })), [axes, rows]);
  const [picked, setPicked] = useState<string | null>(null);
  const axis = axes.find((a) => a.key === picked)
    ?? [...axes].sort((a, b) => counts[b.key].differ - counts[a.key].differ || counts[b.key].shared - counts[a.key].shared)[0];

  const [lo, hi] = useMemo(() => {
    const all = rows.flatMap((r) => platforms.flatMap((p) => span(r.cells[axis?.key]?.values[p], unit) ?? []));
    return all.length ? [Math.min(...all), Math.max(...all)] : [0, 1];
  }, [rows, platforms, axis, unit]);

  if (!axis) return null;
  const differ = summary.major + summary.minor;
  const worst = chart.flags.reduce<SizeChartComparison['flags'][number] | null>((a, b) => (!a || b.delta > a.delta ? b : a), null);
  const headline = platforms.length < 2 ? `Only ${SHOP[platforms[0]].name} has a chart to read`
    : !summary.comparedCells ? 'These charts share no measurement to compare'
    : differ ? `${differ} of ${summary.comparedCells} shared measurements differ` : `All ${summary.comparedCells} shared measurements agree`;
  // The API words its notes in inches. In centimetres only the ones without a figure still read right.
  const notes = [...(summary.notes ?? []), ...(chart.problems ?? [])].map((n) => plain(n, '')).filter(Boolean);

  return (
    <section aria-labelledby="sizes-title">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <p className="text-[15px] font-semibold text-soft">Size charts</p>
          <h2 id="sizes-title" className="display mt-1 text-[clamp(24px,6vw,32px)]">{headline}</h2>
          {worst && <p className="mt-1.5 text-soft">The widest gap is {gap(worst.delta, unit)}: {worst.axis.toLowerCase()} in {worst.size}, larger on {SHOP[worst.high].name}.</p>}
        </div>
        <div className="no-print"><Segments label="Unit" value={unit} onChange={setUnit} options={[{ value: 'inch', label: 'Inches' }, { value: 'cm', label: 'Centimetres' }]} /></div>
      </div>

      <div className="card mt-5 overflow-hidden">
        <div className="scroll-x flex gap-2 border-b border-line p-3 md:px-5" role="group" aria-label="Measurement">
          {axes.map((a) => {
            const c = counts[a.key], active = a.key === axis.key;
            return (
              <button key={a.key} type="button" aria-pressed={active} onClick={() => setPicked(a.key)} className={`btn btn-sm flex-none ${active ? 'btn-main' : 'btn-bare'}`}>
                {a.label}{c.differ > 0 && <span className={`num rounded-full px-1.5 text-[12px] font-bold leading-[18px] ${active ? 'bg-on-act text-act' : 'bg-warn-bg text-warn'}`}>{c.differ}<span className="sr"> differ</span></span>}
              </button>
            );
          })}
        </div>
        <div className="grid gap-x-8 px-4 md:px-6 lg:grid-cols-[210px_minmax(0,1fr)]">
          <div className="hidden pt-6 text-center lg:block">
            <GarmentFigure axis={axis.axis} all={axes.map((a) => a.axis)} className="mx-auto w-[178px]" />
            <p className="mt-2 text-[15px] font-semibold">{axis.axis}</p>
            <p className="text-[14px] text-soft">{axis.basis === 'body' ? 'Measured on the body' : 'Measured on the garment'}</p>
          </div>
          <table className="block w-full md:table md:table-fixed">
            <colgroup className="hidden md:table-column-group"><col className="w-[21%]" /><col />{platforms.map((p) => <col key={p} className="w-[11%]" />)}<col className="w-[17%]" /></colgroup>
            <caption className="sr">{axis.label} by size, in {unit === 'inch' ? 'inches' : 'centimetres'}</caption>
            <thead className="sr md:not-sr-only md:table-header-group">
              <tr>
                <th scope="col" className="py-3 text-left text-[14px] font-semibold text-soft">Size</th>
                <th scope="col" className="num px-4 py-3 text-left text-[13px] font-normal text-mute max-md:hidden"><span className="flex justify-between"><span>{show(lo, unit)}</span><span>{show(hi, unit)} {unit === 'inch' ? 'in' : 'cm'}</span></span></th>
                {platforms.map((p) => <th key={p} scope="col" className="py-3 text-right text-[14px] font-semibold"><span className="inline-flex items-center gap-1.5"><ShopMark shop={p} />{SHOP[p].short}</span></th>)}
                <th scope="col" className="py-3 pl-3 text-right text-[14px] font-semibold text-soft">Result</th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group">{rows.map((r) => <Line key={r.size} row={r} cell={r.cells[axis.key]} platforms={platforms} unit={unit} lo={lo} hi={hi} />)}</tbody>
          </table>
        </div>
        <ul className="mt-2 grid gap-x-8 gap-y-5 border-t border-line bg-sunk p-5 md:grid-cols-3 md:px-6">{SHOPS.map((p) => <Source key={p} shop={p} chart={chart} readAt={readAt} canAdd={canDo(me, 'catalog:compare')} />)}</ul>
      </div>

      {notes.length > 0 && <ul className="mt-4 grid gap-1.5 text-[14px] text-soft">{notes.map((n) => <li key={n} className="flex gap-2"><Info size={16} className="mt-0.5 flex-none text-mute" aria-hidden />{n}</li>)}</ul>}

      {axes.length > 1 && (
        <details className="print-open group mt-4">
          <summary className="btn btn-line no-print list-none">Every measurement in one table</summary>
          <div className="scroll-x card mt-3" tabIndex={0} role="region" aria-label="Every measurement">
            <table className="w-full border-separate border-spacing-0 text-[15px]">
              <thead>
                <tr>
                  <th rowSpan={2} scope="col" className="sticky left-0 z-10 bg-surface px-4 py-3 text-left align-bottom font-semibold">Size</th>
                  {axes.map((a) => <th key={a.key} colSpan={platforms.length} scope="colgroup" className="border-l border-line px-3 pt-3 text-center font-semibold">{a.label}</th>)}
                </tr>
                <tr>{axes.flatMap((a) => platforms.map((p, i) => <th key={a.key + p} scope="col" className={`px-3 py-2 text-center ${i ? '' : 'border-l border-line'}`}><ShopMark shop={p} /><span className="sr">{SHOP[p].name}</span></th>))}</tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.size}>
                    <th scope="row" className="sticky left-0 z-10 border-t border-line bg-surface px-4 py-2.5 text-left font-bold">{r.size}</th>
                    {axes.flatMap((a) => platforms.map((p, i) => {
                      const c = r.cells[a.key], t = text(c?.values[p], unit), far = c?.status === 'mismatch' && c.severity && (c.low === p || c.high === p);
                      return <td key={a.key + p} className={`num whitespace-nowrap border-t border-line px-3 py-2.5 text-center ${i ? '' : 'border-l'} ${far ? `font-bold ${SEVERITY[c.severity!].cell}` : t == null ? 'text-mute' : ''}`}>{t ?? <span aria-label="not published">–</span>}</td>;
                    }))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {SHOPS.some((p) => chart.images[p]) && (
        <p className="no-print mt-3 flex flex-wrap gap-x-5 text-[14px]">{SHOPS.filter((p) => chart.images[p]).map((p) => <a key={p} href={chart.images[p]!} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1 font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">Chart picture on {SHOP[p].name}<ExternalLink size={13} aria-hidden /></a>)}</p>
      )}
      <p className="mt-3 text-[14px] text-mute">Gaps of {gap(chart.tolerance.matchIn, unit)} or less count as agreeing, because shops round inches and centimetres differently. A missing value is never counted as a difference.</p>
    </section>
  );
}
