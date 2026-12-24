'use client';
/**
 * Choosing what to download. The result stands beside the filters and moves
 * with them, so nobody has to build a file to find out what is in it.
 *
 * Every filter value shows how many products it would add to what is already
 * chosen. A value that would leave nothing stays in its place but cannot be
 * picked: removing it would make the list jump under the pointer.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Download, FileSpreadsheet, FileText, Search, X } from 'lucide-react';
import type { ExportFacets, ExportFilters, ExportFormat, ExportPreview, Facet, Posture } from '@/lib/types';
import { api } from '@/lib/api';
import { inr } from '@/lib/format';
import { errorFrom } from '@/lib/messages';
import { Busy, Empty, Notice, Segments, Window } from './ui';

const NONE: ExportFilters = { q: '', categories: [], genders: [], sizes: [], brands: [], position: 'all', matched: 'all', freshOnly: false, minPrice: null, maxPrice: null };
const POSITION: Record<string, string> = { undercut: 'Cheaper elsewhere', winning: 'Lowest on Tata CLiQ', parity: 'Level' };
const BANDS: [string, number | null, number | null][] = [['Under ₹1,000', null, 999], ['₹1,000 to ₹2,499', 1000, 2499], ['₹2,500 to ₹4,999', 2500, 4999], ['₹5,000 and over', 5000, null]];
type ListKey = 'categories' | 'brands' | 'genders' | 'sizes';

function Group({ label, summary, children, start }: { label: string; summary: string; children: React.ReactNode; start?: boolean }) {
  return (
    <details open={start} className="group border-t border-line first:border-0">
      <summary className="flex min-h-[60px] cursor-pointer list-none items-center gap-3 rounded py-2">
        <span className="min-w-0 flex-1"><span className="block font-semibold">{label}</span><span className="block truncate text-[14px] text-soft">{summary}</span></span>
        <ChevronDown size={19} className="flex-none text-mute transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="pb-5">{children}</div>
    </details>
  );
}

function Choices({ options, chosen, onPick, search }: { options: Facet[]; chosen: string[]; onPick: (v: string) => void; search?: string }) {
  const [q, setQ] = useState('');
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q.toLowerCase())) : options;
  if (!options.length) return <p className="text-[15px] text-mute">Nothing to choose from yet.</p>;
  return (
    <>
      {search && options.length > 12 && <label className="field field-row mb-3 !min-h-[44px]"><Search size={17} className="text-mute" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label={search} placeholder={search} /></label>}
      <div className="flex max-h-[248px] flex-wrap gap-2 overflow-y-auto p-0.5">
        {shown.map((o) => {
          const on = chosen.includes(o.value);
          return (
            <button key={o.value} type="button" aria-pressed={on} disabled={!o.count && !on} onClick={() => onPick(o.value)} className={`btn btn-sm ${on ? 'btn-main' : 'btn-line'}`}>
              {on && <Check size={15} aria-hidden />}{o.label}<span className="num font-normal opacity-70">{o.count.toLocaleString('en-IN')}</span>
            </button>
          );
        })}
        {!shown.length && <p className="text-[15px] text-mute">Nothing matches that.</p>}
      </div>
    </>
  );
}

/** `start` carries over the filters of the list it was opened from; `left` is how many of them a file cannot use. */
export function ExportModal({ onClose, start, left = 0 }: { onClose: () => void; start?: Partial<ExportFilters>; left?: number }) {
  const [filters, setFilters] = useState<ExportFilters>({ ...NONE, ...start });
  const [facets, setFacets] = useState<ExportFacets | null>(null);
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  // The count and the values beside it are asked for together: a figure that
  // lags the one next to it reads as a contradiction.
  useEffect(() => {
    const turn = ++latest.current;
    setBusy(true);
    const t = setTimeout(() => {
      Promise.all([api.exportPreview(filters), api.exportFacets(filters)])
        .then(([p, f]) => { if (turn === latest.current) { setPreview(p); setFacets(f); setError(null); } })
        .catch((e) => { if (turn === latest.current) setError(errorFrom(e, 'The filters could not be loaded. Please try again.')); })
        .finally(() => { if (turn === latest.current) setBusy(false); });
    }, 180);
    return () => clearTimeout(t);
  }, [filters]);

  const set = (part: Partial<ExportFilters>) => setFilters((f) => ({ ...f, ...part }));
  const flip = (key: ListKey) => (v: string) => setFilters((f) => ({ ...f, [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v] }));
  const named = (list: Facet[] | undefined, values: string[], all: string) => (values.length ? values.map((v) => list?.find((o) => o.value === v)?.label ?? v).join(', ') : all);
  const priceText = filters.minPrice != null && filters.maxPrice != null ? `${inr(filters.minPrice)} to ${inr(filters.maxPrice)}`
    : filters.minPrice != null ? `From ${inr(filters.minPrice)}` : filters.maxPrice != null ? `Up to ${inr(filters.maxPrice)}` : '';

  const applied = useMemo(() => [
    ...(['categories', 'brands', 'genders', 'sizes'] as const).flatMap((k) => filters[k].map((v) => ({ key: k + v, label: k === 'sizes' ? `Size ${v}` : facets?.[k]?.find((o) => o.value === v)?.label ?? v, drop: () => flip(k)(v) }))),
    ...(priceText ? [{ key: 'price', label: priceText, drop: () => set({ minPrice: null, maxPrice: null }) }] : []),
    ...(filters.position !== 'all' ? [{ key: 'position', label: POSITION[filters.position], drop: () => set({ position: 'all' }) }] : []),
    ...(filters.q ? [{ key: 'q', label: `“${filters.q}”`, drop: () => set({ q: '' }) }] : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [filters, facets, priceText]);

  const n = preview?.count ?? 0;
  const parts = preview ? [
    { n: preview.undercut, label: 'cheaper elsewhere', colour: 'var(--lose)' },
    { n: Math.max(0, preview.matched - preview.undercut - preview.cliqCheapest), label: 'level', colour: 'var(--edge)' },
    { n: preview.cliqCheapest, label: 'lowest on Tata CLiQ', colour: 'var(--win)' },
    { n: Math.max(0, n - preview.matched), label: 'without a match', colour: 'var(--line)' },
  ].filter((p) => p.n > 0) : [];
  const price = (key: 'minPrice' | 'maxPrice', label: string, hint?: number) => (
    <label className="flex-1 text-[14px] font-semibold">{label}
      <span className="field field-row mt-1.5 !min-h-[44px] font-normal"><span aria-hidden className="text-mute">₹</span><input type="number" inputMode="numeric" min={0} value={filters[key] ?? ''} placeholder={hint != null ? String(Math.round(hint)) : ''} onChange={(e) => set({ [key]: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) } as Partial<ExportFilters>)} /></span>
    </label>
  );
  const ready = n > 0 && !busy;
  const button = (
    <a href={ready ? api.exportUrl(filters, format) : undefined} aria-disabled={!ready} onClick={(e) => { if (!ready) e.preventDefault(); }} role={ready ? undefined : 'link'} className="btn btn-main flex-none md:w-full">
      {busy ? <Busy /> : <Download size={18} aria-hidden />}{n ? `Download ${n.toLocaleString('en-IN')} ${n === 1 ? 'product' : 'products'}` : 'Nothing to download'}
    </a>
  );

  return (
    <Window title="Export comparisons" onClose={onClose} width={1040}>
      {facets?.savedTotal === 0 ? (
        <div className="px-5 pb-8 md:px-7"><Empty icon={<FileSpreadsheet size={26} aria-hidden />} title="Nothing to export yet">Compare some products first. Every saved comparison can then be downloaded here.</Empty></div>
      ) : (
        <div className="grid items-start gap-x-8 px-5 pb-28 md:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)] md:px-7 md:pb-7">
          <div className="min-w-0">
            {error && <Notice>{error}</Notice>}
            {left > 0 && <Notice tone="info">{left === 1 ? 'One filter on the list does' : `${left} filters on the list do`} not apply to files, so this file may hold more products than the list.</Notice>}
            <label className="field field-row !rounded-full !pl-5"><Search size={19} className="flex-none text-mute" aria-hidden /><input value={filters.q} onChange={(e) => set({ q: e.target.value })} aria-label="Search products to export" placeholder="Brand, product or listing number" /></label>
            {applied.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {applied.map((a) => <button key={a.key} type="button" onClick={a.drop} aria-label={`Remove ${a.label}`} className="btn btn-sm bg-sunk">{a.label}<X size={14} aria-hidden /></button>)}
                <button type="button" onClick={() => setFilters(NONE)} className="btn btn-sm btn-bare">Clear all</button>
              </div>
            )}
            {!facets ? !error && <div className="mt-4 grid gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-14 rounded" />)}</div> : (
              <div className="mt-3">
                <Group label="Category" summary={named(facets.categories, filters.categories, 'All categories')} start><Choices options={facets.categories} chosen={filters.categories} onPick={flip('categories')} search="Find a category" /></Group>
                <Group label="Price position" summary={filters.position === 'all' ? 'Every position' : POSITION[filters.position]}><Choices options={facets.positions.map((o) => ({ ...o, label: POSITION[o.value] ?? o.label }))} chosen={[filters.position]} onPick={(v) => set({ position: (filters.position === v ? 'all' : v) as Posture })} /></Group>
                <Group label="Brand" summary={named(facets.brands, filters.brands, 'All brands')}><Choices options={facets.brands} chosen={filters.brands} onPick={flip('brands')} search="Find a brand" /></Group>
                <Group label="Gender" summary={named(facets.genders, filters.genders, 'Everyone')}><Choices options={facets.genders} chosen={filters.genders} onPick={flip('genders')} /></Group>
                <Group label="Size" summary={filters.sizes.length ? filters.sizes.join(', ') : 'Any size'}><Choices options={facets.sizes} chosen={filters.sizes} onPick={flip('sizes')} /><p className="mt-3 text-[14px] text-mute">Sizes come from the matched Myntra and Ajio listings.</p></Group>
                <Group label="Tata CLiQ price" summary={priceText || (facets.priceRange ? `${inr(facets.priceRange.min)} to ${inr(facets.priceRange.max)}` : 'Any price')}><div className="flex gap-3">{price('minPrice', 'From', facets.priceRange?.min)}{price('maxPrice', 'To', facets.priceRange?.max)}</div>
                  <div className="mt-3 flex flex-wrap gap-2">{BANDS.map(([label, lo, hi]) => { const on = filters.minPrice === lo && filters.maxPrice === hi; return <button key={label} type="button" aria-pressed={on} onClick={() => set(on ? { minPrice: null, maxPrice: null } : { minPrice: lo, maxPrice: hi })} className={`btn btn-sm ${on ? 'btn-main' : 'btn-line'}`}>{label}</button>; })}</div>
                </Group>
              </div>
            )}
          </div>

          <aside className="stage mt-6 rounded-xl p-5 md:sticky md:top-[88px] md:mt-0 md:p-6" aria-label="What you will download">
            <p aria-live="polite"><span className="display num block text-[44px]">{preview ? n.toLocaleString('en-IN') : <span className="text-mute">…</span>}</span><span className="text-soft">{n === 1 ? 'product' : 'products'} in the file</span></p>
            {n > 0 && (
              <>
                <div className="mt-5 flex h-3 gap-[2px] overflow-hidden rounded-full" aria-hidden>{parts.map((p) => <span key={p.label} style={{ width: `${(p.n / n) * 100}%`, background: p.colour }} />)}</div>
                <ul className="mt-3 grid gap-1.5 text-[15px]">{parts.map((p) => <li key={p.label} className="flex items-center gap-2.5"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: p.colour }} /><b className="num">{p.n.toLocaleString('en-IN')}</b><span className="text-soft">{p.label}</span></li>)}</ul>
                {preview!.totalGap > 0 && <p className="mt-4 text-[15px] text-soft">Matching every lower price would take <b className="num text-ink">{inr(preview!.totalGap)}</b> off in total.</p>}
              </>
            )}
            <div className="mt-6 border-t border-line pt-5">
              <Segments label="File type" value={format} onChange={setFormat} options={[{ value: 'xlsx', label: <><FileSpreadsheet size={17} aria-hidden />Excel</> }, { value: 'pdf', label: <><FileText size={17} aria-hidden />PDF</> }]} />
              <p className="mt-3 text-[14px] text-soft">{format === 'xlsx' ? 'Every field, ready to sort and filter.' : 'A summary to read and share.'}</p>
              <div className="mt-5 max-md:hidden">{button}</div>
            </div>
          </aside>
          <div className="fixed inset-x-0 bottom-0 z-10 flex justify-end border-t border-line bg-ground px-5 py-3 md:hidden" style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>{button}</div>
        </div>
      )}
    </Window>
  );
}
