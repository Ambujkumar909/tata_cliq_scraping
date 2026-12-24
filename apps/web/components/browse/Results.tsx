'use client';
/**
 * The list and everything that shapes it: filters on the left where the eye
 * starts, what is applied above the products, the order beside the count. On a
 * phone, filters and order float just above the tab bar.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDownUp, ArrowRight, Bookmark, LayoutGrid, List, PackageSearch, SlidersHorizontal, X } from 'lucide-react';
import { CATALOGUE_SORTS, chipsOf, EVERYTHING, filterCount, isEverything, SORT_WORDS, viewOf, writeLook, type Look, type SavedView } from '@/lib/browse';
import type { Browsing } from '@/lib/useBrowse';
import { ProductCard, ProductRow } from '@/components/ProductCard';
import { Empty, Notice, Segments, ShopMark, Window } from '@/components/ui';
import { FilterPanel } from './Filters';

/** Some views end in work on another screen. This is the way there. */
const NEXT: Record<string, { href: string; label: string }> = { review: { href: '/review', label: 'Decide these pairs' }, charts_to_add: { href: '/size-charts', label: 'Add the charts' } };
const count = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'product' : 'products'}`;

function useLaptop() {
  const [laptop, set] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1080px)'), on = () => set(m.matches);
    on(); m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return laptop;
}

function SaveView({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  if (text == null) return <button type="button" onClick={() => setText(name.slice(0, 40))} className="btn btn-sm btn-bare"><Bookmark size={15} aria-hidden />Save view</button>;
  return (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSave(text.trim()); setText(null); } }}>
      {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
      <input autoFocus value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Escape') setText(null); }} aria-label="Name of this view" className="field !min-h-[40px] !w-[200px] text-[15px]" />
      <button type="submit" className="btn btn-sm btn-main">Save</button>
    </form>
  );
}

export function Results({ list, title, onOpen, currentId, firstView, viewKey, showPanel = true, saved, onSaved, sheet, onSheet }: {
  list: Browsing; title: string; onOpen: (id: string) => void; currentId?: string | null;
  firstView: 'grid' | 'list'; viewKey: string;
  /** Off while the comparison stands beside the list and leaves no room for filters. */
  showPanel?: boolean;
  saved: SavedView[]; onSaved: (v: SavedView[]) => void; sheet: boolean; onSheet: (open: boolean) => void;
}) {
  const { look, page, items, total, loading, error, go } = list;
  const laptop = useLaptop();
  const [view, setView] = useState(firstView);
  const top = useRef<HTMLElement>(null);
  useEffect(() => { try { const v = localStorage.getItem(viewKey); if (v === 'list' || v === 'grid') setView(v); } catch { /* storage is off in private windows */ } }, [viewKey]);
  const chooseView = (v: 'grid' | 'list') => { setView(v); try { localStorage.setItem(viewKey, v); } catch { /* as above */ } };

  const apply = (next: Look) => {
    go(next);
    // A new selection is read from its first product, not from the middle.
    if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: 'start' });
  };
  const whole = look.scope === 'all';
  const beside = laptop && showPanel && !whole && Boolean(page?.all);
  const chips = useMemo(() => chipsOf(look, page?.facets), [look, page]);
  const applied = filterCount(look), query = writeLook(look), on = page ? viewOf(look, page.views) : null;
  const savedOn = saved.find((s) => s.query === query);
  const next = on ? NEXT[on] : undefined;
  const sorts = whole ? CATALOGUE_SORTS : (page?.sorts ?? []).map((s) => ({ ...s, label: SORT_WORDS[s.value] ?? s.label }));
  const sortNow = whole ? look.sort || 'relevance' : page?.sort ?? '';
  const sort = (className: string, icon?: ReactNode) => (
    <span className={`relative inline-flex min-w-0 ${className}`}>
      {icon}
      <select value={sortNow} onChange={(e) => apply({ ...look, sort: e.target.value })} aria-label="Sort by" className={icon ? 'min-h-[48px] w-full min-w-0 appearance-none truncate bg-transparent pl-10 pr-4 text-[15px] font-semibold' : 'field !min-h-[44px] !w-auto !rounded-full !pl-5 text-[15px] font-semibold'}>
        {sorts.map((s) => <option key={s.value} value={s.value} className="bg-surface text-ink">{s.label}</option>)}
      </select>
    </span>
  );
  const filterButton = (className: string) => (
    <button type="button" onClick={() => onSheet(true)} className={className}><SlidersHorizontal size={18} aria-hidden />Filters{applied > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-on-act px-1.5 text-[12px] font-bold text-act">{applied}<span className="sr"> applied</span></span>}</button>
  );

  return (
    <section ref={top} id="products" className={`mt-7 md:mt-9 ${beside ? 'filtered grid grid-cols-[256px_minmax(0,1fr)] items-start gap-x-8' : ''}`} aria-labelledby="products-title">
      {beside && page && (
        <aside aria-label="Filters" id="filters" className="sticky top-4 -ml-2 max-h-[calc(100dvh-32px)] overflow-y-auto pb-6 pr-1 [scrollbar-width:thin]"><FilterPanel look={look} page={page} onLook={apply} /></aside>
      )}

      <div className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-3">
          <div className="min-w-0">
            <h2 id="products-title" className="title-2">{title}</h2>
            <p className="num mt-0.5 min-h-[24px] text-[15px] text-soft" role="status">{total == null ? '' : count(total)}{total != null && !whole && page && total < page.all ? ` of ${page.all.toLocaleString('en-IN')}` : ''}</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {next && total ? <Link href={next.href} className="btn btn-main">{next.label}<ArrowRight size={17} aria-hidden /></Link> : null}
            {!beside && !whole && page && filterButton('btn btn-line hidden md:inline-flex')}
            {sorts.length > 0 && sort('max-md:hidden')}
            <Segments label="Show as" value={view} onChange={chooseView} options={[{ value: 'grid', label: <LayoutGrid size={18} aria-hidden />, name: 'Photos' }, { value: 'list', label: <List size={18} aria-hidden />, name: 'List' }]} />
          </div>
        </div>

        {chips.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="Applied filters">
            {chips.map((c) => <button key={c.key} type="button" onClick={() => apply(c.without)} aria-label={`Remove ${c.label}`} className="btn btn-sm bg-sunk !pr-3 ring-1 ring-inset ring-line hover:ring-edge">{c.label}<X size={15} className="text-mute" aria-hidden /></button>)}
            <button type="button" onClick={() => apply({ ...EVERYTHING, scope: look.scope })} className="btn btn-sm btn-bare">Clear all</button>
            {!whole && (savedOn
              ? <button type="button" onClick={() => onSaved(saved.filter((s) => s !== savedOn))} className="btn btn-sm btn-bare">Remove saved view</button>
              : !on && <SaveView key={query} name={chips.map((c) => c.label).join(', ')} onSave={(name) => onSaved([...saved.filter((s) => s.name !== name), { name, query }].slice(-8))} />)}
          </div>
        )}

        <div className={`mt-5 transition-opacity duration-200 ${loading && items.length ? 'opacity-60' : ''}`} aria-busy={loading}>
          {error && <div className="mb-6"><Notice className="mb-3">{error}</Notice><button type="button" className="btn btn-main" onClick={() => list.read(1)}>Try again</button></div>}
          {!error && !loading && !items.length && (
            chips.length ? (
              <Empty icon={<PackageSearch size={26} aria-hidden />} title="No product fits all of that" action={<div className="flex flex-wrap justify-center gap-2">{chips.length > 1 && <button type="button" onClick={() => apply(chips[chips.length - 1].without)} className="btn btn-main">Remove {chips[chips.length - 1].label}</button>}<button type="button" onClick={() => apply(EVERYTHING)} className={`btn ${chips.length > 1 ? 'btn-line' : 'btn-main'}`}>Clear all</button>{!whole && look.q && <button type="button" onClick={() => apply({ ...EVERYTHING, q: look.q, scope: 'all' })} className="btn btn-line">Search the whole catalogue</button>}</div>}>
                {whole ? 'Try a brand, a colour or a product type, or paste the Tata CLiQ link instead.' : 'Take one filter off, or clear them all.'}
              </Empty>
            ) : <Empty icon={<PackageSearch size={26} aria-hidden />} title={whole ? 'The catalogue is empty' : 'Nothing has been compared yet'}>{whole ? 'Products appear here once the Tata CLiQ catalogue has been loaded.' : 'Paste a Tata CLiQ link, import a sheet, or open a product from the whole catalogue.'}</Empty>
          )}
          {view === 'grid' ? (
            <div className="grid-catalogue">
              {items.map((p) => <div key={p.id} id={`p-${p.id}`}><ProductCard p={p} onOpen={onOpen} current={p.id === currentId} /></div>)}
              {loading && !items.length && Array.from({ length: 10 }, (_, i) => <div key={i}><div className="skeleton aspect-[4/5] rounded-lg" /><div className="skeleton mt-3 h-4 w-1/2 rounded-sm" /><div className="skeleton mt-2 h-6 w-2/3 rounded-sm" /></div>)}
            </div>
          ) : loading && !items.length ? <div className="card divide-y divide-line">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="p-3"><div className="skeleton h-[60px] rounded" /></div>)}</div> : items.length > 0 && (
            <div className="card overflow-hidden">
              <div aria-hidden className="row-products hidden border-b border-line px-3 py-3 text-[13px] font-semibold text-soft lg:grid">
                <span className="col-span-2">Product</span>
                {(['tatacliq', 'myntra', 'ajio'] as const).map((s) => <span key={s} className="flex items-center justify-end gap-1.5"><ShopMark shop={s} />{s === 'tatacliq' ? 'CLiQ' : s === 'myntra' ? 'Myntra' : 'Ajio'}</span>)}
                <span className="text-center max-xl:hidden">Lowest to highest</span><span className="text-right">Tata CLiQ is</span>
              </div>
              <div className="divide-y divide-line">{items.map((p) => <div key={p.id} id={`p-${p.id}`}><ProductRow p={p} onOpen={onOpen} current={p.id === currentId} /></div>)}</div>
            </div>
          )}
        </div>

        {total != null && items.length < total && items.length > 0 && (
          <div className="mt-12 flex flex-col items-center gap-3">
            <p className="num text-[14px] text-soft">Showing {items.length.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}</p>
            <button type="button" onClick={list.more} disabled={loading} className="btn btn-line">{loading ? 'Loading' : 'Show more products'}</button>
          </div>
        )}

        {/* In thumb reach for as long as the list is on the screen. */}
        {sorts.length > 0 && (
          <div className="sticky bottom-[calc(70px+env(safe-area-inset-bottom))] z-20 mt-6 flex justify-center md:hidden">
            <div className="flex max-w-full items-center rounded-full bg-act text-on-act shadow-float">
              {!whole && <>{filterButton('flex min-h-[48px] items-center gap-2 rounded-l-full pl-5 pr-4 text-[15px] font-semibold')}<span aria-hidden className="h-6 w-px bg-on-act opacity-30" /></>}
              {sort('min-w-0 max-w-[210px] rounded-full', <ArrowDownUp size={17} aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2" />)}
            </div>
          </div>
        )}
      </div>

      {sheet && page && !beside && (
        <Window title="Filters" onClose={() => onSheet(false)} bottom footer={(
          <div className="flex flex-none gap-2 border-t border-line bg-ground px-5 py-3" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
            <button type="button" disabled={isEverything(look)} onClick={() => apply(EVERYTHING)} className="btn btn-line !min-h-[50px]">Clear all</button>
            <button type="button" onClick={() => onSheet(false)} className="btn btn-main num !min-h-[50px] flex-1">{total ? `Show ${count(total)}` : 'No products fit'}</button>
          </div>
        )}>
          <div className="px-3 pb-3 md:px-5"><FilterPanel look={look} page={page} onLook={apply} /></div>
        </Window>
      )}
    </section>
  );
}
