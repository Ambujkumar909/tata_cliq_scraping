'use client';
/**
 * The full comparison report: the answer and its evidence on the stage, then
 * every field side by side. Used by /report/[id], and printed from there.
 *
 * Grey always means "nothing published", never a difference: a shop often
 * leaves a field out, and colouring a blank would invent a difference.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, CircleAlert, ExternalLink, Lightbulb, Printer, RefreshCw } from 'lucide-react';
import type { MatchReport as Report, ReportCell, ReportColumn, ReportGroup, ReportRow, Verdict } from '@/lib/types';
import { api } from '@/lib/api';
import { since } from '@/lib/format';
import { SHOP, verdictOf } from '@/lib/price';
import { errorFrom, finding, findings, matchTypeLabel, rowLabel, shopStatus } from '@/lib/messages';
import { TagRail } from './PriceRail';
import SizeChartTable from './SizeChartTable';
import { AjioChart } from './AjioChart';
import { Busy, Notice, Photo, ShopMark } from './ui';

const VERDICT: Record<Verdict, { dot: string; said: string }> = {
  best: { dot: 'bg-win', said: 'agrees or is better' },
  moderate: { dot: 'bg-transparent', said: '' },
  low: { dot: 'bg-lose', said: 'differs or is worse' },
  na: { dot: 'bg-transparent', said: '' },
};
const GROUP: Record<ReportGroup['id'], { title: string; note?: string }> = {
  pricing: { title: 'Price and offers' }, product: { title: 'Product' }, specifications: { title: 'Specifications' },
  content: { title: 'Listing quality', note: 'How much each shop tells the shopper.' },
  scores: { title: 'How closely they match', note: 'Each score compares that shop’s listing with Tata CLiQ’s.' },
};
const ORDER: ReportGroup['id'][] = ['pricing', 'product', 'specifications', 'content', 'scores'];
// Shown large on the stage, so the table does not repeat them.
const ON_STAGE = new Set(['Product Image']);

/** A found pair counts as matched only once it is proven. */
const stateOf = (c: ReportColumn) => (c.status === 'matched' && c.proven === false ? 'pending_review' : c.status);
const filled = (c?: ReportCell) => c?.value != null && c.value !== '' && c.value !== '—';
/** The same words as Tata CLiQ's are not a difference, whatever the figure was graded. */
const isLow = (c: ReportCell | undefined, source?: ReportCell) => c?.verdict === 'low' && !(filled(source) && c.value === source!.value);
const differs = (r: ReportRow) => r.cells.some((c) => isLow(c, r.cells[0]));
const tidy = (v: string) => v.replace(/% OFF$/, '% off').replace(/^In Stock$/i, 'In stock').replace(/^Out of Stock$/i, 'Out of stock').replace(/(\d)★/, '$1 of 5');

function Value({ cell, first, column, source, strong }: { cell?: ReportCell; first?: ReportCell; column: ReportColumn; source: boolean; strong?: boolean }) {
  if (!filled(cell)) {
    if (source && cell?.value === '—') return <span className="text-mute">Reference</span>;
    return <span className="text-mute">{column.status !== 'matched' && !source ? 'No match' : 'Not available'}</span>;
  }
  const v = VERDICT[cell!.verdict === 'low' && !isLow(cell, first) ? 'moderate' : cell!.verdict];
  return (
    <span className={`flex items-start gap-2 ${strong ? 'font-bold' : ''}`}>
      {!source && <span aria-hidden className={`mt-[.5em] h-2 w-2 flex-none rounded-full ${v.dot}`} />}
      <span className="min-w-0 break-words">{tidy(cell!.value!)}{!source && v.said ? <span className="sr">, {v.said}</span> : null}</span>
    </span>
  );
}

/** Three columns where they fit; on a phone each field becomes a short block with the three shops under it. */
function Fields({ groups, columns, prices }: { groups: ReportGroup[]; columns: ReportColumn[]; prices: Report['summary']['prices'] }) {
  return (
    <table className="block w-full md:table md:table-fixed md:border-separate md:border-spacing-0">
      <caption className="sr">Every field compared across the three shops</caption>
      <thead className="sticky top-[60px] z-10 hidden md:table-header-group lg:top-0">
        <tr>
          <th scope="col" className="w-[19%] border-b border-edge bg-ground py-3 pr-4 text-left text-[14px] font-semibold text-soft">Field</th>
          {columns.map((c) => (
            <th key={c.key} scope="col" className="border-b border-edge bg-ground py-3 pr-4 text-left">
              <span className="flex flex-wrap items-center gap-x-2 text-[15px]"><ShopMark shop={c.platform} />{SHOP[c.platform]?.name ?? c.label}
                <span className="num ml-auto pr-2 font-semibold text-soft">{prices[c.platform] != null ? `₹${Math.round(prices[c.platform]!).toLocaleString('en-IN')}` : shopStatus(stateOf(c)).label}</span></span>
            </th>
          ))}
        </tr>
      </thead>
      {groups.map((g) => (
        <tbody key={g.id} id={`f-${g.id}`} className="block scroll-mt-32 md:table-row-group">
          <tr className="block md:table-row"><th colSpan={columns.length + 1} scope="rowgroup" className="block pb-2 pt-9 text-left md:table-cell">
            <span className="title-2">{GROUP[g.id]?.title ?? g.title}</span>{GROUP[g.id]?.note && <span className="block text-[14px] font-normal text-soft md:ml-3 md:inline">{GROUP[g.id].note}</span>}
          </th></tr>
          {g.rows.map((r) => {
            // On a phone, short values stand in three columns; long ones take a line each.
            const short = r.cells.every((c) => (c.value ?? '').length <= 13);
            return (
            <tr key={r.label} className={`border-t border-line py-3 text-[15px] md:table-row md:py-0 ${short ? 'grid grid-cols-3 gap-x-2' : 'block'}`}>
              <th scope="row" className={`block pb-1.5 text-left align-top text-[14px] ${short ? 'col-span-3' : ''} md:table-cell md:border-t md:border-line md:py-3 md:pr-4 ${r.emphasis ? 'font-bold' : 'font-semibold text-soft'}`}>{rowLabel(r.label)}</th>
              {columns.map((c, i) => (
                <td key={c.key} className="flex items-start gap-2 py-1 align-top md:table-cell md:border-t md:border-line md:py-3 md:pr-5">
                  <span className="md:hidden"><ShopMark shop={c.platform} /><span className="sr">{SHOP[c.platform]?.name}: </span></span>
                  <Value cell={r.cells.find((x) => x.column === c.key)} first={r.cells[0]} column={c} source={i === 0} strong={r.emphasis} />
                </td>
              ))}
            </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

function Points({ title, icon, items }: { title: string; icon: React.ReactNode; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="keep">
      <h2 className="flex items-center gap-2 text-[16px]">{icon}{title}</h2>
      <ul className="mt-2 grid gap-1.5 text-[15px] text-soft">{items.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  );
}

export function MatchReport({ productId }: { productId: string }) {
  const [data, setData] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [onlyDifferent, setOnlyDifferent] = useState(false);

  const load = useCallback(async (refresh = false) => {
    setBusy(true); setError(null);
    try { setData(await api.report(productId, refresh)); }
    catch (e) { setError(errorFrom(e, 'This report could not be loaded. Please try again.')); }
    finally { setBusy(false); }
  }, [productId]);
  useEffect(() => { load(); }, [load]);

  // A browser names the saved PDF after the page title, so give it a useful one.
  useEffect(() => {
    if (!data) return undefined;
    const before = document.title;
    document.title = `PriceLens report: ${[data.header.brand, data.header.title].filter(Boolean).join(' ').slice(0, 70) || data.header.listingId}`;
    return () => { document.title = before; };
  }, [data]);

  const groups = useMemo(() => ORDER.flatMap((id) => {
    const g = data?.groups.find((x) => x.id === id);
    const rows = g?.rows.filter((r) => !ON_STAGE.has(r.label) && (!onlyDifferent || differs(r))) ?? [];
    return g && rows.length ? [{ ...g, rows }] : [];
  }), [data, onlyDifferent]);

  if (!data && !error) {
    return (
      <div role="status" className="grid gap-5">
        <div className="skeleton h-[420px] rounded-xl" />
        <p className="flex items-center gap-3 text-soft"><Busy /> Preparing the report. A product seen for the first time takes a few seconds.</p>
        <div className="skeleton h-72 rounded-lg" />
      </div>
    );
  }
  if (!data) return <div><Notice>{error}</Notice><button type="button" onClick={() => load()} className="btn btn-main">Try again</button></div>;

  const { header, columns, decision, sizeChart } = data;
  const v = verdictOf(data.summary.prices, data.summary.outcome);
  const pictures = data.groups.find((g) => g.id === 'product')?.rows.find((r) => r.label === 'Product Image')?.cells ?? [];
  const missing = columns.filter((c) => c.role !== 'source' && !c.detailAvailable && c.status === 'matched');
  const unproven = columns.filter((c) => c.role !== 'source' && stateOf(c) !== 'matched');
  const old = columns.filter((c) => c.priceOutdated);
  const differences = data.groups.reduce((n, g) => n + g.rows.filter((r) => !ON_STAGE.has(r.label) && differs(r)).length, 0);
  const why = findings(decision.whyThisMatch), against = findings(decision.differencesFound), notes = findings(decision.catalogInsights).filter((t) => !(sizeChart && /^size charts?\b/i.test(t)) && !/overall similarity/i.test(t));
  const action = finding(decision.recommendedAction);
  const sizes = sizeChart?.summary, sizesDiffer = sizes ? sizes.major + sizes.minor : 0;

  return (
    <article className="print-root">
      <section className="stage overflow-hidden rounded-xl">
        <div className="grid gap-x-9 gap-y-7 p-5 md:p-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)] xl:p-10">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-soft">{header.brand}<span className="font-normal"> · {header.listingId}</span></p>
            <p className="mt-1 text-[17px] leading-snug text-soft">{header.title}</p>
            <h1 className={`display title-1 mt-4 ${v.kind === 'lose' ? 'text-lose' : v.kind === 'win' ? 'text-win' : ''}`}>{v.long}</h1>
            {action && <p className="mt-3 max-w-[54ch] text-[16px] text-soft">{action}</p>}
            <div className="mt-8 lg:mt-10"><TagRail key={data.generatedAt} prices={data.summary.prices} /></div>
          </div>
          <ul className="grid grid-cols-3 gap-2.5 self-start md:gap-4">
            {columns.map((c) => {
              const src = pictures.find((p) => p.column === c.key)?.value;
              const inner = src
                ? <Photo src={src} alt={`${SHOP[c.platform].name} photo`} className="aspect-[3/4] rounded-lg" eager />
                : <div className="grid aspect-[3/4] place-items-center rounded-lg border border-dashed border-edge p-2 text-center text-[14px] text-soft">{shopStatus(c.status).label}</div>;
              return (
                <li key={c.key} className="min-w-0">
                  {inner}
                  <p className="mt-2.5 flex items-center gap-1.5 text-[14px] font-semibold"><ShopMark shop={c.platform} />{SHOP[c.platform].name}</p>
                  {stateOf(c) === 'pending_review' && <p className="mt-0.5 text-[13px] font-semibold text-warn">Waiting for review</p>}
                  {c.role !== 'source' && stateOf(c) === 'matched' && <p className="mt-0.5 text-[13px] text-soft">{matchTypeLabel(c.matchType)}</p>}
                  {c.role === 'source' && <p className="mt-0.5 text-[13px] text-soft">Compared from</p>}
                  {c.url && <a href={c.url} target="_blank" rel="noreferrer" className="no-print inline-flex min-h-[44px] items-center gap-1 text-[14px] font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">Open<span className="sr"> on {SHOP[c.platform].name}</span><ExternalLink size={13} aria-hidden /></a>}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="no-print flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line px-5 py-3.5 md:px-8 xl:px-10">
          <p className="text-[14px] text-soft">{data.cached ? `Prices checked ${since(data.savedAt ?? data.matchedAt)}` : 'Prices checked just now'}</p>
          <div className="flex gap-2 md:ml-auto">
            <button type="button" onClick={() => load(true)} disabled={busy} className="btn btn-line">{busy ? <Busy /> : <RefreshCw size={17} aria-hidden />}{busy ? 'Checking' : 'Refresh'}</button>
            <button type="button" onClick={() => window.print()} className="btn btn-main"><Printer size={17} aria-hidden />Save as PDF</button>
          </div>
        </div>
      </section>

      {error && <Notice className="mt-5">{error}</Notice>}
      {(missing.length > 0 || unproven.length > 0 || old.length > 0 || sizesDiffer > 0) && (
        <div className="mt-4 grid gap-2.5">
          {old.length > 0 && <Notice tone="warn" className=""><b>These prices may have changed.</b> {old.map((c) => `${SHOP[c.platform].name} was read ${c.priceAt ? since(c.priceAt) : 'at an unknown time'}`).join(', ')}. Refresh to read today’s.</Notice>}
          {unproven.map((c) => <Notice key={c.key} tone="warn" className=""><b>{SHOP[c.platform].name}: {shopStatus(stateOf(c)).label.toLowerCase()}.</b> {shopStatus(stateOf(c)).detail}{stateOf(c) === 'pending_review' && <> <Link href="/review" className="no-print whitespace-nowrap font-semibold underline underline-offset-4">Go to review</Link></>}</Notice>)}
          {missing.length > 0 && <Notice tone="info" className="">Some {missing.map((c) => SHOP[c.platform].name).join(' and ')} details aren’t available yet. Fields marked “Not available” are missing, not different.</Notice>}
          {sizes && sizesDiffer > 0 && <Notice tone={sizes.major ? 'error' : 'warn'} className=""><b>The size charts differ</b> on {sizesDiffer} of {sizes.comparedCells} shared measurements. <a href="#sizes" className="no-print whitespace-nowrap font-semibold underline underline-offset-4">See the size charts</a></Notice>}
        </div>
      )}

      {(why.length > 0 || against.length > 0 || notes.length > 0) && (
        <section className="card mt-5 grid gap-x-10 gap-y-7 p-5 md:grid-cols-2 md:p-7 lg:grid-cols-[.9fr_.9fr_1.3fr]" aria-label="Why this result">
          <Points title="Why it is the same product" icon={<Check size={18} className="text-win" aria-hidden />} items={why} />
          <Points title="What differs" icon={<CircleAlert size={18} className="text-warn" aria-hidden />} items={against} />
          <Points title="Worth knowing" icon={<Lightbulb size={18} className="text-mute" aria-hidden />} items={notes} />
        </section>
      )}

      {sizeChart && <div id="sizes" className="mt-10 scroll-mt-24"><SizeChartTable chart={sizeChart} readAt={data.matchedAt} /></div>}
      {data.ajioChart && !data.ajioChart.ajioOwn && <AjioChart chart={data.ajioChart} />}

      <section className="mt-10" aria-labelledby="fields">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="fields" className="display text-[clamp(24px,6vw,32px)]">Side by side</h2>
          <button type="button" aria-pressed={onlyDifferent} disabled={!differences} onClick={() => setOnlyDifferent((x) => !x)} className={`btn no-print ${onlyDifferent ? 'btn-main' : 'btn-line'}`}>{differences ? <>Only what differs<span className="num opacity-70">{differences}</span></> : 'No differences found'}</button>
        </div>
        <Fields groups={groups} columns={columns} prices={data.summary.prices} />
        <p className="mt-6 flex flex-wrap gap-x-6 gap-y-1 text-[14px] text-soft">
          <span className="inline-flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full bg-win" />Agrees with Tata CLiQ, or the better figure</span>
          <span className="inline-flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full bg-lose" />Differs, or the weaker figure</span>
        </p>
      </section>

      {/* Paper has no links to press, so the addresses are written out. */}
      <div className="print-only mt-6 text-[9px]">
        <p>PriceLens report for {header.listingId}. Prices checked {data.matchedAt ? new Date(data.matchedAt).toLocaleString('en-IN') : 'at an unknown time'}. Printed {new Date().toLocaleString('en-IN')}.</p>
        {columns.filter((c) => c.url).map((c) => <p key={c.key} className="break-all">{SHOP[c.platform].name}: {c.url}</p>)}
      </div>
    </article>
  );
}
