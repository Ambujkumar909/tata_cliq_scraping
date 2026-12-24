'use client';
/**
 * One product against Myntra and Ajio: the answer first, then what each shop
 * asks, then why these are the same product. A side panel on large screens, so
 * the catalogue stays in view; a full sheet on a phone.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Check, ChevronLeft, ChevronRight, ExternalLink, RefreshCw, X } from 'lucide-react';
import type { Comparison, CompetitorMatch, Platform } from '@/lib/types';
import { api } from '@/lib/api';
import { inr, since } from '@/lib/format';
import { SHOP, SHOPS, isProven, proofOf, shopState, verdictOf } from '@/lib/price';
import { errorFrom, shopStatus } from '@/lib/messages';
import { TagRail } from './PriceRail';
import { Busy, Notice, Photo, ShopMark } from './ui';

const VERDICT_TONE = { lose: 'text-lose', win: 'text-win', tie: '', none: 'text-soft' };

/** The time a price was read, when that was more than a day ago. */
const outdated = (price: number | null | undefined, at: string | null | undefined, matchedAt: string) => {
  const when = at ?? matchedAt;
  return price != null && Date.now() - Date.parse(when) >= 24 * 3600_000 ? when : null;
};
const sourceValue = (field: string, v: string | number | boolean | string[]) => (Array.isArray(v) ? v.join(', ')
  : typeof v === 'boolean' ? (v ? 'in stock' : 'out of stock') : typeof v === 'number' && ['price', 'mrp'].includes(field) ? inr(v) : String(v));

function Proof({ m }: { m: CompetitorMatch }) {
  const facts = [
    proofOf(m),
    m.imageCheck?.colorConfirmed ? 'Colour confirmed' : null,
    m.colorDiffers ? 'Colour name differs' : null,
  ].filter(Boolean);
  return facts.length ? <p className="mt-1 flex items-start gap-1.5 text-[14px] text-soft"><Check size={16} className="mt-0.5 flex-none text-win" aria-hidden />{facts.join(' · ')}</p> : null;
}

function ShopRow({ shop, image, title, price, mrp, discount, sizes, url, match, lowest, old }: {
  shop: Platform; image?: string | null; title?: string | null; price?: number | null; mrp?: number | null; discount?: number | null;
  sizes?: string[]; url?: string | null; match?: CompetitorMatch; lowest: boolean;
  /** When an out-of-date price was read. */
  old?: string | null;
}) {
  const missing = match && match.status !== 'matched' ? match : null;
  const waiting = match?.status === 'matched' && !isProven(match);
  const said = missing || waiting ? shopStatus(shopState(match!)) : null;
  return (
    <li className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-4 py-5 md:grid-cols-[92px_minmax(0,1fr)] md:gap-x-5">
      {missing
        ? <div className="grid aspect-[4/5] place-items-center self-start rounded border border-dashed border-edge"><ShopMark shop={shop} large /></div>
        : <Photo src={image} alt={`${SHOP[shop].name} photo`} className="aspect-[4/5] self-start rounded" />}
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h3 className="flex items-center gap-2 text-[16px]"><ShopMark shop={shop} />{SHOP[shop].name}{lowest && <span className="chip tone-win">Lowest</span>}</h3>
          {!missing && (
            <p className="flex items-baseline gap-2 max-md:w-full max-md:flex-row-reverse max-md:justify-end">
              {mrp && mrp !== price ? <span className="num text-[14px] text-mute"><span className="sr">MRP </span><s>{inr(mrp)}</s></span> : null}
              {discount ? <span className="num text-[14px] text-soft">{Math.round(discount)}% off</span> : null}
              <span className="price text-[24px]">{inr(price)}</span>
            </p>
          )}
        </div>
        {missing ? (
          <div className="mt-1.5 text-[15px]">
            <p className="font-semibold">{said!.label}</p>
            <p className="text-soft">{said!.detail}</p>
            {missing.checkedAt && <p className="mt-1 text-[14px] text-mute">Last checked {since(missing.checkedAt)}</p>}
            {missing.candidates?.length ? (
              <ul className="mt-3 grid gap-2">
                {missing.candidates.map((c, i) => (
                  <li key={c.url ?? i}>
                    <a href={c.url ?? undefined} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center gap-3 rounded bg-sunk px-3 py-1.5 text-[14px] hover:text-ink">
                      <span className="line-clamp-1 flex-1">{c.title}</span><span className="num font-semibold">{inr(c.price)}</span><ExternalLink size={15} className="flex-none text-mute" aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            ) : missing.nearest?.title ? <p className="mt-1 text-[14px] text-mute">Closest listing: {missing.nearest.title}</p> : null}
          </div>
        ) : (
          <>
            {title && <p className="mt-1 line-clamp-2 text-[14px] text-soft">{title}</p>}
            {waiting ? (
              <div className="mt-2 text-[14px] text-soft"><span className="chip tone-warn">{said!.label}</span><p className="mt-1.5">{said!.detail} <Link href="/review" className="font-semibold text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">Go to review</Link></p></div>
            ) : match && <Proof m={match} />}
            {old && <p className="mt-2 text-[14px] text-warn">Price read {since(old)}. Refresh for today’s.</p>}
            {match?.conflicts?.map((c) => <p key={c.field} className="mt-2 text-[14px] text-warn">{c.label}: sources disagree. {c.values.map((x) => `${x.source}: ${sourceValue(c.field, x.value)}`).join('; ')}.</p>)}
            {sizes?.length ? <p className="mt-2 text-[14px]"><span className="text-mute">Sizes </span><span className="num">{sizes.join(', ')}</span></p> : null}
            {url && <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">See it on {SHOP[shop].name}<ExternalLink size={14} aria-hidden /></a>}
          </>
        )}
      </div>
    </li>
  );
}

export function ComparisonPanel({ productId, onClose, onCompared, onStep, position }: {
  productId: string;
  onClose: () => void;
  /** A finished comparison changes the position figures and this product's card, which cannot refetch by themselves. */
  onCompared?: (id: string, cmp: Comparison) => void;
  /** Moves to the next or previous product in the list behind the panel. */
  onStep?: (by: 1 | -1) => void;
  position?: { index: number; count: number };
}) {
  const [data, setData] = useState<Comparison | null>(null);
  const [state, setState] = useState<'loading' | 'refreshing' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState('');
  // Answers can arrive out of order when stepping quickly; only the latest counts.
  const latest = useRef('');

  const load = useCallback(async (refresh = false) => {
    latest.current = productId;
    setState(refresh ? 'refreshing' : 'loading'); setError('');
    if (!refresh) setData(null);
    try {
      const d = await api.product(productId, refresh);
      if (latest.current !== productId) return;
      setData(d); setState('ready');
      onCompared?.(productId, d);
    } catch (e) {
      if (latest.current !== productId) return;
      setError(errorFrom(e, 'This comparison could not be loaded. Please try again.')); setState('failed');
    }
  }, [productId, onCompared]);
  useEffect(() => { load(); }, [load]);

  const a = data?.anchor;
  const v = verdictOf(data?.summary.prices, data?.summary.outcome);
  const proven = data ? (['myntra', 'ajio'] as const).map((k) => data.competitors[k]).filter(isProven) : [];
  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-ground px-3 py-2 md:px-5">
        <button type="button" onClick={onClose} className="btn btn-bare btn-icon" aria-label="Close comparison"><X size={22} /></button>
        {onStep && position && position.index >= 0 && (
          <div className="flex items-center gap-1 text-[14px] text-soft">
            <button type="button" disabled={position.index <= 0} onClick={() => onStep(-1)} className="btn btn-bare btn-icon" aria-label="Previous product"><ChevronLeft size={22} /></button>
            <span className="num" aria-live="polite">{position.index + 1} of {position.count}</span>
            <button type="button" disabled={position.index >= position.count - 1} onClick={() => onStep(1)} className="btn btn-bare btn-icon" aria-label="Next product"><ChevronRight size={22} /></button>
          </div>
        )}
        <Link href={`/report/${productId}`} className="btn btn-line btn-sm">Full report</Link>
      </div>

      {state === 'loading' && (
        <div className="grid gap-5 p-5 md:p-7" role="status">
          <div className="skeleton h-[330px] rounded-xl" />
          <p className="flex items-center gap-3 text-soft"><Busy /> Comparing with Myntra and Ajio. A product seen for the first time takes a few seconds.</p>
          {[0, 1].map((i) => <div key={i} className="skeleton h-28 rounded-lg" />)}
        </div>
      )}
      {state === 'failed' && (
        <div className="p-5 md:p-7">
          <Notice>{error}</Notice>
          <button type="button" onClick={() => load()} className="btn btn-main">Try again</button>
        </div>
      )}

      {a && data && (
        <>
          <section className="stage px-5 pb-7 pt-6 md:px-7">
            <p className="text-[14px] font-semibold text-soft">{a.brand}{a.color ? ` · ${a.color}` : ''}{a.styleCode ? ` · ${a.styleCode}` : ''}</p>
            <p className="mt-1 text-[16px] leading-snug text-soft">{a.title.startsWith(a.brand) ? a.title.slice(a.brand.length).trim() : a.title}</p>
            <h2 className={`display mt-3 text-[clamp(27px,7vw,36px)] ${VERDICT_TONE[v.kind]}`}>{v.long}</h2>
            <div className="mt-6"><TagRail key={data.matchedAt} prices={data.summary.prices} /></div>
          </section>

          <div className="flex-1 px-5 md:px-7">
            <ul className="divide-y divide-line">
              <ShopRow shop="tatacliq" image={a.image} price={a.price} mrp={a.mrp} discount={a.discountPercent} url={a.url} lowest={data.summary.cheapest?.platform === 'tatacliq' && proven.length > 0} old={outdated(a.price, a.priceAt, data.matchedAt)} />
              {SHOPS.slice(1).map((k) => {
                const m = data.competitors[k as 'myntra' | 'ajio'], p = m.product;
                return <ShopRow key={k} shop={k} image={p?.image} title={p?.title} price={p?.price} mrp={p?.mrp} discount={p?.discountPercent} sizes={p?.sizes} url={p?.url} match={m} lowest={data.summary.cheapest?.platform === k} old={outdated(p?.price, p?.priceAt, data.matchedAt)} />;
              })}
            </ul>
          </div>

          <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-line bg-ground px-5 py-3 md:px-7" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
            <p className="text-[14px] text-soft">Prices checked {since(data.matchedAt)}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => load(true)} disabled={state === 'refreshing'} className="btn btn-line">{state === 'refreshing' ? <Busy /> : <RefreshCw size={17} aria-hidden />}<span>{state === 'refreshing' ? 'Checking' : 'Refresh'}</span></button>
              <Link href={`/report/${productId}`} className="btn btn-main hidden sm:inline-flex">Full report <ArrowRight size={18} aria-hidden /></Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
