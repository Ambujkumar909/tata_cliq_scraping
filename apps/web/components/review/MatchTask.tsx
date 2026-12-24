'use client';
/** One doubtful match: two photos, the facts that agree or do not, and two answers. */
import { useRef, useState } from 'react';
import { Check, ExternalLink, SkipForward, X } from 'lucide-react';
import type { ReviewItem, ReviewSide } from '@/lib/types';
import { inr } from '@/lib/format';
import { SHOP } from '@/lib/price';
import { Photo, ShopMark } from '@/components/ui';

const same = (a?: string | number | null, b?: string | number | null) => (a == null || b == null ? null : String(a).trim().toLowerCase() === String(b).trim().toLowerCase());

function Side({ side, shop, big, onBig }: { side: ReviewSide; shop: 'tatacliq' | 'myntra' | 'ajio'; big?: string | null; onBig?: (u: string) => void }) {
  const more = (side.images ?? []).filter((u) => u && u !== side.image).slice(0, 4);
  return (
    <div className="min-w-0">
      <p className="mb-2.5 flex items-center justify-between gap-2 text-[15px] font-semibold"><span className="flex items-center gap-2"><ShopMark shop={shop} />{SHOP[shop].name}</span>{side.url && <a href={side.url} target="_blank" rel="noreferrer" aria-label={`Open on ${SHOP[shop].name}`} className="btn btn-bare btn-icon -my-2"><ExternalLink size={17} /></a>}</p>
      <Photo src={big ?? side.image} alt={`${SHOP[shop].name} photo of ${side.title ?? 'the product'}`} className="aspect-[4/5] rounded-lg [&>img]:object-contain" eager />
      {onBig && more.length > 0 && (
        <div className="mt-2.5 flex gap-2" role="group" aria-label="More photos">
          {[side.image, ...more].filter((u): u is string => Boolean(u)).map((u, i) => <button key={u} type="button" aria-label={`Photo ${i + 1}`} aria-pressed={(big ?? side.image) === u} onClick={() => onBig(u)} className={`w-14 max-w-[18%] rounded ${(big ?? side.image) === u ? 'ring-2 ring-ink' : ''}`}><Photo src={u} className="aspect-[4/5] rounded" /></button>)}
        </div>
      )}
    </div>
  );
}

function Fact({ label, a, b, agree }: { label: string; a?: string | null; b?: string | null; agree: boolean | null }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 border-t border-line py-3 md:grid-cols-[110px_1fr_1fr_120px] md:items-center">
      <dt className="text-[14px] text-mute max-md:col-span-2 max-md:mb-1 max-md:flex max-md:justify-between">{label}<Mark agree={agree} className="md:hidden" /></dt>
      <dd className="num text-[15px]">{a ?? <span className="text-mute">Not given</span>}</dd><dd className="num text-[15px]">{b ?? <span className="text-mute">Not given</span>}</dd>
      <Mark agree={agree} className="justify-end max-md:hidden" />
    </div>
  );
}
const Mark = ({ agree, className }: { agree: boolean | null; className: string }) => (agree == null ? <span className={className} /> : <span className={`flex items-center gap-1.5 text-[14px] font-semibold ${agree ? 'text-win' : 'text-warn'} ${className}`}>{agree ? <Check size={15} aria-hidden /> : <X size={15} aria-hidden />}{agree ? 'Same' : 'Differs'}</span>);

/** Dragged far enough to the side, a card answers for itself. Vertical movement still scrolls. */
function useSwipe(on: boolean, answer: (v: 'same' | 'different') => void) {
  const from = useRef<{ x: number; y: number } | null>(null);
  const [dx, setDx] = useState(0);
  const end = () => { if (from.current && Math.abs(dx) > 110) answer(dx > 0 ? 'same' : 'different'); from.current = null; setDx(0); };
  return {
    dx,
    props: on ? {
      onTouchStart: (e: React.TouchEvent) => { const t = e.touches[0]; from.current = e.touches.length === 1 && !(e.target as HTMLElement).closest('button, a') ? { x: t.clientX, y: t.clientY } : null; },
      onTouchMove: (e: React.TouchEvent) => { const t = e.touches[0], f = from.current; if (!f) return; const x = t.clientX - f.x, y = t.clientY - f.y; if (!dx && Math.abs(y) > Math.abs(x)) { from.current = null; return; } setDx(x); },
      onTouchEnd: end, onTouchCancel: () => { from.current = null; setDx(0); },
      style: { touchAction: 'pan-y', transform: dx ? `translateX(${dx}px) rotate(${dx / 60}deg)` : undefined, transition: dx ? 'none' : 'transform .25s var(--ease)' } as React.CSSProperties,
    } : {},
  };
}

export function MatchTask({ item, canDecide, onDecide, onSkip, more }: { item: ReviewItem; canDecide: boolean; onDecide: (v: 'same' | 'different') => void; onSkip: () => void; more: boolean }) {
  const [big, setBig] = useState<string | null>(null);
  const { anchor: a, candidate: b } = item;
  const { dx, props } = useSwipe(canDecide, onDecide);
  return (
    <article className="card relative overflow-clip" {...props}>
      {Math.abs(dx) > 30 && <span aria-hidden className={`absolute top-6 z-10 rounded-full px-5 py-2.5 text-[17px] font-bold ${dx > 0 ? 'left-5 bg-win-bg text-win' : 'right-5 bg-lose-bg text-lose'} ${Math.abs(dx) > 110 ? 'ring-2 ring-current' : ''}`}>{dx > 0 ? 'Same product' : 'Different'}</span>}
      <div className="grid gap-x-10 p-4 md:p-7 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="mx-auto grid w-full max-w-[720px] grid-cols-2 gap-3 md:gap-5"><Side side={a} shop="tatacliq" big={big} onBig={setBig} /><Side side={b} shop={item.platform} /></div>
        <div className="mt-6 xl:mt-0">
          <h2 className="title-2">{a.title}</h2>
          <p className="mt-2 text-soft">
            {item.garmentScore != null && <>The photos are {Math.round(item.garmentScore * 100)}% alike. {Math.round((item.threshold ?? 0.9) * 100)}% is needed to confirm a match automatically. </>}
            {(item.listings ?? 1) > 1 && <>Your answer covers {item.listings} Tata CLiQ listings of this style.</>}
          </p>
          <dl className="mt-5">
            <Fact label="Brand" a={a.brand} b={b.brand} agree={same(a.brand, b.brand)} />
            <Fact label="Name" a={a.title} b={b.title} agree={null} />
            <Fact label="Colour" a={a.color} b={b.color} agree={item.labelConflict ? false : same(a.color, b.color)} />
            <Fact label="MRP" a={a.mrp != null ? inr(a.mrp) : null} b={b.mrp != null ? inr(b.mrp) : null} agree={same(a.mrp, b.mrp)} />
            <Fact label="Price" a={a.price != null ? inr(a.price) : null} b={b.price != null ? inr(b.price) : null} agree={null} />
          </dl>
        </div>
      </div>
      {canDecide ? (
        <div className="sticky bottom-[calc(57px+env(safe-area-inset-bottom))] flex items-center gap-2 border-t border-line bg-surface p-3 md:bottom-0 md:p-5">
          <button type="button" onClick={() => onDecide('same')} className="btn btn-main flex-1 max-md:!px-3 md:!min-h-[52px]"><Check size={19} aria-hidden />Same product</button>
          <button type="button" onClick={() => onDecide('different')} className="btn btn-line flex-1 max-md:!px-3 md:!min-h-[52px]"><X size={19} aria-hidden />Different</button>
          {more && <button type="button" onClick={onSkip} className="btn btn-bare max-md:w-11 max-md:!px-0" aria-label="Decide later"><SkipForward size={18} aria-hidden /><span className="max-md:hidden">Later</span></button>}
        </div>
      ) : <p className="border-t border-line bg-sunk px-5 py-4 text-center text-[15px] text-soft">Your role can view these pairs. A reviewer or an admin decides them.</p>}
    </article>
  );
}
