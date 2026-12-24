'use client';
/** One tap to the work that is waiting, with how much of it there is. */
import { Bookmark } from 'lucide-react';
import type { BrowsePage } from '@/lib/types';
import { EVERYTHING, readLook, VIEW, viewOf, writeLook, type Look, type SavedView } from '@/lib/browse';

export function viewLook(v: BrowsePage['views'][number]): Look {
  return { ...EVERYTHING, picks: Object.fromEntries(Object.entries(v.filter).map(([k, x]) => [k, [x]])), sort: VIEW[v.value]?.sort ?? '' };
}
/** The views worth showing: those with something in them, and the one being looked at. */
export const viewsShown = (page: Omit<BrowsePage, 'items'>, look: Look) => { const on = viewOf(look, page.views); return page.views.filter((v) => v.count > 0 || v.value === on); };

export function Views({ page, look, saved, catalogue, onLook }: { page: Omit<BrowsePage, 'items'> | null; look: Look; saved: SavedView[]; catalogue?: number | null; onLook: (l: Look) => void }) {
  if (!page) return <div className="skeleton h-11 w-full max-w-[720px] rounded-full" />;
  const on = viewOf(look, page.views), query = writeLook(look);
  const savedOn = saved.find((s) => s.query === query);
  const pill = (key: string, label: string, count: number | null, active: boolean, next: Look, icon?: React.ReactNode) => (
    <button key={key} type="button" aria-pressed={active} onClick={() => onLook(next)} className={`btn flex-none !px-4 ${active ? 'btn-main' : 'bg-surface text-ink ring-1 ring-inset ring-line hover:ring-edge'}`}>
      {icon}{label}{count != null && <span className={`num font-normal ${active ? 'opacity-80' : 'text-mute'}`}>{count.toLocaleString('en-IN')}</span>}
    </button>
  );
  return (
    <div className="scroll-x -mx-4 flex gap-2 px-4 py-0.5 md:-mx-6 md:px-6 lg:mx-0 lg:flex-wrap lg:px-0.5" role="group" aria-label="Views">
      {pill('everything', 'All compared', page.all, on === '' && !savedOn, EVERYTHING)}
      {viewsShown(page, look).map((v) => pill(v.value, VIEW[v.value]?.label ?? v.label, v.count, on === v.value && !savedOn, viewLook(v)))}
      {saved.map((s) => pill(`saved-${s.name}`, s.name, null, savedOn === s, readLook(new URLSearchParams(s.query)), <Bookmark size={15} aria-hidden />))}
      {catalogue != null && pill('all', 'Whole catalogue', catalogue, on === 'all', { ...EVERYTHING, scope: 'all' })}
    </div>
  );
}
