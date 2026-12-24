'use client';
/**
 * The opening scene: how Tata CLiQ stands today, and the products behind the
 * number, one at a time on the rail with the largest gaps first.
 */
import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { api } from '@/lib/api';
import type { InsightRow, Insights, Stats } from '@/lib/types';
import { inr } from '@/lib/format';
import { verdictOf } from '@/lib/price';
import { TagRail } from './PriceRail';
import { Photo, Segments } from './ui';

function Standing({ stats }: { stats: Stats }) {
  const { win, tie, lose, total } = stats.positioning;
  const parts = [
    { n: lose, label: 'cheaper elsewhere', colour: 'var(--lose)' },
    { n: tie, label: 'level', colour: 'var(--edge)' },
    { n: win, label: 'lowest on CLiQ', colour: 'var(--win)' },
  ];
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full" aria-hidden>
        {parts.filter((p) => p.n > 0).map((p) => <span key={p.label} style={{ width: `${(p.n / total) * 100}%`, background: p.colour }} />)}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5">
        {parts.map((p) => (
          <div key={p.label} className="flex items-center gap-2 text-[14px]">
            <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: p.colour }} />
            <dd className="num order-2 font-bold">{p.n}</dd><dt className="order-3 text-soft">{p.label}</dt>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Stage({ stats, onOpen, version }: { stats: Stats | null; onOpen: (id: string) => void; version: number }) {
  const [insights, setInsights] = useState<Insights | null>(null);
  const [side, setSide] = useState<'undercuts' | 'wins'>('undercuts');
  const [picked, setPicked] = useState(0);
  useEffect(() => { api.insights(12).then(setInsights).catch(() => {}); }, [version]);
  // Open on whichever list has something in it.
  useEffect(() => { if (insights && !insights.undercuts.length && insights.wins.length) setSide('wins'); }, [insights]);

  if (!stats || !insights) return <div className="skeleton h-[560px] rounded-xl md:h-[430px]" aria-label="Loading today’s position" />;
  const { lose, total, avgUndercut } = stats.positioning;
  if (!total) {
    return (
      <section className="stage rounded-xl px-6 py-12 md:px-10 md:py-16">
        <h1 className="display title-1 max-w-[18ch]">See where Tata CLiQ stands on price</h1>
        <p className="mt-3 max-w-[56ch] text-soft">Open any product below, or paste a Tata CLiQ link, to compare it with the same item on Myntra and Ajio. Your position appears here once products are compared.</p>
      </section>
    );
  }

  const rows: InsightRow[] = insights[side].slice(0, 6);
  const hero = rows[Math.min(picked, rows.length - 1)];
  const v = hero ? verdictOf(hero.prices) : null;
  return (
    <section className="stage overflow-hidden rounded-xl" aria-label="Price position">
      <div className="grid gap-x-10 gap-y-8 p-5 md:p-8 lg:grid-cols-[minmax(270px,0.8fr)_minmax(0,1.9fr)] xl:p-10">
        <div className="flex flex-col">
          <h1 className="display title-1">{lose ? <><span className="num">{lose}</span> of <span className="num">{total}</span> products cost less elsewhere</> : `Tata CLiQ holds the lowest price on all ${total}`}</h1>
          {lose > 0 && <p className="mt-3 text-soft">On those, rivals are <b className="num text-ink">{inr(avgUndercut)}</b> lower on average.</p>}
          <div className="mt-6"><Standing stats={stats} /></div>
          <div className="mt-7 lg:mt-auto lg:pt-8">
            <Segments label="Which products to show" value={side} onChange={(s) => { setSide(s); setPicked(0); }}
              options={[{ value: 'undercuts', label: 'Biggest gaps' }, { value: 'wins', label: 'Biggest wins' }]} />
          </div>
        </div>

        {hero && v ? (
          <div className="min-w-0">
            <div className="grid grid-cols-[112px_minmax(0,1fr)] gap-x-5 gap-y-6 md:grid-cols-[208px_minmax(0,1fr)] md:gap-x-7">
              <button type="button" onClick={() => onOpen(hero.id)} aria-label={`Open the comparison for ${hero.title}`} className="rounded-lg md:row-span-2">
                <Photo key={hero.id} src={hero.image} className="aspect-[4/5] rounded-lg" eager />
              </button>
              <div className="min-w-0 self-center md:self-start">
                <p className="text-[14px] font-semibold text-soft">{hero.brand}</p>
                <h2 className="title-2 mt-1 line-clamp-3 md:line-clamp-2">{hero.title.startsWith(hero.brand) ? hero.title.slice(hero.brand.length).trim() : hero.title}</h2>
                <p className={`mt-2 text-[16px] font-semibold ${v.kind === 'lose' ? 'text-lose' : v.kind === 'win' ? 'text-win' : ''}`}>{v.long}</p>
              </div>
              <div className="col-span-2 md:col-span-1 md:col-start-2"><TagRail key={hero.id} prices={hero.prices} /></div>
            </div>
          </div>
        ) : <p className="self-center text-soft">{side === 'wins' ? 'No product is lowest on Tata CLiQ yet.' : 'No product is cheaper elsewhere.'}</p>}
      </div>

      {rows.length > 0 && hero && (
        <div className="flex items-center gap-3 border-t border-line px-5 py-3.5 md:px-8 xl:px-10">
          <div className="scroll-x flex flex-1 gap-2.5 p-1" role="group" aria-label="Products">
            {rows.map((r) => (
              <button key={r.id} type="button" aria-pressed={r.id === hero.id} aria-label={`${r.title}, ${inr(Math.abs(r.gap))} ${side === 'wins' ? 'lower' : 'higher'} on Tata CLiQ`} onClick={() => setPicked(rows.indexOf(r))}
                className={`flex flex-none items-center gap-2.5 rounded p-1 pr-3 text-left transition-colors ${r.id === hero.id ? 'bg-surface ring-1 ring-edge' : 'hover:bg-surface'}`}>
                <Photo src={r.image} className="h-12 w-10 rounded-sm" />
                <span className={`num text-[15px] font-semibold ${side === 'wins' ? 'text-win' : 'text-lose'}`}>{inr(Math.abs(r.gap))}</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => onOpen(hero.id)} className="btn btn-main hidden flex-none md:inline-flex">Open comparison <ArrowRight size={18} aria-hidden /></button>
        </div>
      )}
      {hero && <div className="px-5 pb-5 md:hidden"><button type="button" onClick={() => onOpen(hero.id)} className="btn btn-main w-full">Open comparison <ArrowRight size={18} aria-hidden /></button></div>}
    </section>
  );
}
