'use client';
/**
 * The price rail: a line from the lowest price to the highest, with each shop's
 * price hanging where it truly falls. The coloured stretch is the gap between
 * Tata CLiQ and its best rival. The line shows distance between prices, not
 * size from zero, so every price is always printed beside its mark.
 */
import type { CSSProperties, ReactNode } from 'react';
import { inr } from '@/lib/format';
import { SHOP, SHOPS, placeOnRail, verdictOf, type Prices } from '@/lib/price';
import type { Platform } from '@/lib/types';
import { ShopMark } from './ui';

function spoken(prices: Prices) {
  return SHOPS.filter((s) => prices[s] != null).map((s) => `${SHOP[s].name} ${inr(prices[s])}`).join(', ');
}
function gapSpan(prices: Prices) {
  const v = verdictOf(prices), placed = placeOnRail(prices, 0);
  const own = placed.find((p) => p.shop === 'tatacliq'), rival = placed.find((p) => p.shop === v.rival);
  if (!own || !rival || !v.gap) return null;
  return { left: Math.min(own.at, rival.at), width: Math.abs(own.at - rival.at), kind: v.kind, from: own.at > rival.at ? 'right' : 'left' };
}

/** For cards and rows: letters on a line. */
export function MiniRail({ prices, className = '' }: { prices: Prices; className?: string }) {
  const placed = placeOnRail(prices, 15);
  if (placed.length < 2) return null;
  const g = gapSpan(prices);
  return (
    <div role="img" aria-label={`Prices from lowest to highest: ${spoken(prices)}`} className={`relative h-5 ${className}`} style={{ marginInline: 10 }}>
      <span className="rail-bar" style={{ top: 9 }} />
      {g && <span className={`rail-gap ${g.kind}`} style={{ top: 9, left: `${g.left}%`, width: `${g.width}%`, animation: 'none' }} />}
      {placed.map((p) => <span key={p.shop} className="absolute top-0 -ml-2.5" style={{ left: `${p.hang}%` }}><ShopMark shop={p.shop} /></span>)}
    </div>
  );
}

/** Swing tags on a rail, for the stage. Phones get the same prices as a list with bars. */
export function TagRail({ prices, notes = {} }: { prices: Prices; notes?: Partial<Record<Platform, ReactNode>> }) {
  const placed = placeOnRail(prices, 44);
  if (!placed.length) return null;
  const g = gapSpan(prices), v = verdictOf(prices);
  const lo = placed[0].price;
  const best = placed.filter((p) => p.price === lo).map((p) => p.shop);
  return (
    <>
      <div className="rail hidden md:block" style={{ height: 196, marginInline: 62 }} aria-hidden>
        <span className="rail-bar" style={{ top: 26, left: -62, right: -62 }} />
        {g && (
          <>
            <span className={`rail-gap ${g.kind}`} style={{ top: 26, left: `${g.left}%`, width: `${g.width}%`, '--from': g.from } as CSSProperties} />
            <span className={`absolute top-0 -translate-x-1/2 whitespace-nowrap text-[15px] font-semibold num ${g.kind === 'lose' ? 'text-lose' : 'text-win'}`} style={{ left: `${g.left + g.width / 2}%` }}>{inr(v.gap)}</span>
          </>
        )}
        <svg className="absolute left-0 w-full overflow-visible" style={{ top: 27, height: 40 }} viewBox="0 0 100 40" preserveAspectRatio="none">
          {placed.map((p) => <path key={p.shop} d={`M${p.at} 0L${p.hang} 40`} stroke="var(--edge)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" fill="none" />)}
        </svg>
        {placed.map((p, i) => (
          <div key={p.shop} className="swing" style={{ left: `${p.hang}%`, top: 56, '--d': `${i * 0.09}s` } as CSSProperties}>
            <div>
              <div className={`tag ${best.includes(p.shop) ? 'best' : ''}`} style={{ '--hole': 'var(--stage)' } as CSSProperties}>
                <span className="flex items-center justify-center gap-1.5 text-[14px] font-semibold"><ShopMark shop={p.shop} />{SHOP[p.shop].name}</span>
                <span className="price mt-1.5 block text-[23px]">{inr(p.price)}</span>
                <span className="mt-1 block text-[13px] text-soft">{notes[p.shop] ?? (best.includes(p.shop) ? 'Lowest' : `${inr(p.price - lo)} more`)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>

      <ol className="grid gap-3 md:sr">
        {placed.map((p) => (
          <li key={p.shop} className="grid grid-cols-[26px_1fr_auto] items-center gap-x-3">
            <ShopMark shop={p.shop} large />
            <span className="min-w-0">
              <span className="block text-[15px] font-semibold leading-tight">{SHOP[p.shop].name}</span>
              <span className="block text-[13px] text-soft">{notes[p.shop] ?? (best.includes(p.shop) ? 'Lowest' : `${inr(p.price - lo)} more`)}</span>
            </span>
            <span className="price text-[22px]">{inr(p.price)}</span>
            <span aria-hidden className="col-span-3 mt-2 h-1 rounded-full bg-line"><span className={`block h-1 rounded-full ${p.shop === 'tatacliq' ? (v.kind === 'lose' ? 'bg-lose' : v.kind === 'win' ? 'bg-win' : 'bg-edge') : 'bg-edge'}`} style={{ width: `${Math.max(3, p.at)}%` }} /></span>
          </li>
        ))}
      </ol>
    </>
  );
}
