'use client';
import { memo } from 'react';
import type { ProductListItem } from '@/lib/types';
import { inr } from '@/lib/format';
import { api } from '@/lib/api';
import { verdictOf } from '@/lib/price';
import { MiniRail } from './PriceRail';
import { Photo } from './ui';

// Pointing at a product usually means opening it. Each uncompared one is warmed
// up once, so the comparison is running, or done, by the time it is pressed.
const warmed = new Set<string>();
export function warmUp(p: ProductListItem) {
  if (p.comparison || warmed.has(p.id)) return;
  warmed.add(p.id);
  api.prefetch(p.id);
}

const TONE = { lose: 'text-lose', win: 'text-win', tie: 'text-soft', none: 'text-mute' };
export function answer(p: ProductListItem) {
  if (!p.comparison) return { kind: 'none' as const, text: 'Not compared yet', old: false };
  const v = verdictOf(p.comparison.prices, p.comparison.outcome);
  const old = v.kind !== 'none' && (p.comparison.pricesOutdated?.length ?? 0) > 0;
  return { kind: v.kind, text: v.short, old };
}

/** One product on the catalogue wall: the photo, the price, and who is cheaper. */
export const ProductCard = memo(function ProductCard({ p, onOpen, current }: { p: ProductListItem; onOpen: (id: string) => void; current?: boolean }) {
  const a = answer(p);
  return (
    <button type="button" onClick={() => onOpen(p.id)} onPointerEnter={() => warmUp(p)} onFocus={() => warmUp(p)}
      className="lazy-row group flex w-full flex-col rounded-lg text-left" aria-current={current || undefined}>
      <span className={`relative block w-full overflow-hidden rounded-lg transition-shadow duration-300 group-hover:shadow-lift ${current ? 'ring-2 ring-ink ring-offset-4 ring-offset-ground' : ''}`}>
        <Photo src={p.image} className="aspect-[4/5] [&>img]:transition-transform [&>img]:duration-700 [&>img]:ease-out motion-safe:group-hover:[&>img]:scale-[1.035]" />
      </span>
      <span className="mt-3 block text-[14px] font-semibold leading-tight">{p.brand}</span>
      <span className="mt-0.5 line-clamp-2 min-h-[2.7em] text-[14px] leading-[1.35] text-soft lg:line-clamp-1 lg:min-h-0">{p.title.startsWith(p.brand) ? p.title.slice(p.brand.length).trim() : p.title}</span>
      <span className="mt-2 flex flex-wrap items-baseline gap-x-2">
        <span className="price text-[22px]">{inr(p.price)}</span>
        {p.mrp && p.mrp !== p.price ? <span className="num text-[14px] text-mute line-through">{inr(p.mrp)}</span> : null}
      </span>
      <span className={`mt-1 block text-[14px] font-semibold num ${TONE[a.kind]}`}>{a.text}</span>
      {a.old && <span className="block text-[13px] text-warn">Prices need a refresh</span>}
      {p.comparison ? <span className="mt-2.5 block"><MiniRail prices={p.comparison.prices} /></span> : null}
    </button>
  );
});

/** The same product as a row, for reading many quickly. */
export const ProductRow = memo(function ProductRow({ p, onOpen, current }: { p: ProductListItem; onOpen: (id: string) => void; current?: boolean }) {
  const a = answer(p);
  const prices = p.comparison?.prices;
  const cell = (n: number | undefined, best: boolean) => <span className={`num hidden text-right text-[15px] lg:block ${n == null ? 'text-mute' : best ? 'font-bold' : 'text-soft'}`}>{n == null ? '–' : inr(n)}</span>;
  const best = p.comparison?.cheapest?.platform;
  return (
    <button type="button" onClick={() => onOpen(p.id)} onPointerEnter={() => warmUp(p)} onFocus={() => warmUp(p)} aria-current={current || undefined}
      className={`row-products grid w-full px-3 py-2.5 text-left transition-colors hover:bg-sunk ${current ? 'bg-sunk' : ''}`}>
      <Photo src={p.image} className="h-[60px] w-12 rounded-sm" />
      <span className="min-w-0">
        <span className="block truncate text-[14px] font-semibold">{p.brand}</span>
        <span className="line-clamp-2 text-[14px] leading-snug text-soft lg:line-clamp-1">{p.title.startsWith(p.brand) ? p.title.slice(p.brand.length).trim() : p.title}</span>
      </span>
      <span className="text-right lg:hidden"><span className="price block text-[17px]">{inr(p.price)}</span><span className={`num block text-[13px] font-semibold ${TONE[a.kind]}`}>{a.text}</span></span>
      {cell(p.price ?? undefined, best === 'tatacliq')}{cell(prices?.myntra, best === 'myntra')}{cell(prices?.ajio, best === 'ajio')}
      <span className="hidden xl:block">{prices ? <MiniRail prices={prices} /> : null}</span>
      <span className={`num hidden text-right text-[14px] font-semibold lg:block ${TONE[a.kind]}`}>{a.text}</span>
    </button>
  );
});
