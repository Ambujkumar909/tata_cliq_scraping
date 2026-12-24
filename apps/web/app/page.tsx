'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { asExport, isEverything, keepViews, savedViews, viewOf, VIEW, type SavedView } from '@/lib/browse';
import { useBrowse } from '@/lib/useBrowse';
import { canDo, useMe } from '@/lib/me';
import type { Comparison, Stats } from '@/lib/types';
import { Shell } from '@/components/Shell';
import { Stage } from '@/components/Stage';
import { Finder } from '@/components/Finder';
import { Results } from '@/components/browse/Results';
import { Shortcuts } from '@/components/browse/Shortcuts';
import { Views } from '@/components/browse/Views';
import { RecentSearches } from '@/components/RecentSearches';
import { ComparisonPanel } from '@/components/Comparison';
import { ExportModal } from '@/components/ExportModal';
import { ImportModal } from '@/components/ImportModal';
import { Window } from '@/components/ui';

/** True on screens wide enough to keep the comparison docked beside the products. */
function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1600px)');
    const on = () => setWide(m.matches);
    on(); m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

function Catalogue() {
  // Only what this role may do is offered: a button the server will refuse is a dead end.
  const me = useMe();
  const wide = useWide();
  const list = useBrowse('pl-catalogue', 'attention');
  const { look, go, page, items, setItems, read } = list;
  const [stats, setStats] = useState<Stats | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [saved, setSaved] = useState<SavedView[]>([]);
  // Moves on whenever a comparison lands, so the figures above are read again.
  const [version, setVersion] = useState(0);
  const user = me?.user.id;
  useEffect(() => { api.stats().then(setStats).catch(() => {}); }, [version]);
  useEffect(() => { if (user) setSaved(savedViews(user)); }, [user]);
  const save = (v: SavedView[]) => { setSaved(v); if (user) keepViews(user, v); };

  // The compared product's card is patched from the answer in hand: reading the
  // whole list again would throw the reader back to its first page.
  const compared = useCallback((id: string, cmp: Comparison) => {
    setItems((all) => all.map((p) => (p.id === id ? { ...p, comparison: { ...cmp.summary, matchedAt: cmp.matchedAt } } : p)));
    setVersion((v) => v + 1);
  }, [setItems]);

  const index = items.findIndex((p) => p.id === openId);
  const step = useCallback((by: 1 | -1) => {
    const next = items[index + by];
    if (!next) return;
    setOpenId(next.id);
    document.getElementById(`p-${next.id}`)?.scrollIntoView({ block: 'nearest' });
  }, [items, index]);
  const close = useCallback(() => setOpenId(null), []);
  useEffect(() => {
    if (!openId || !wide) return undefined;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [openId, wide, close]);

  const panel = openId ? <ComparisonPanel productId={openId} onClose={close} onCompared={compared} onStep={index >= 0 ? step : undefined} position={{ index, count: items.length }} /> : null;
  const docked = Boolean(panel) && wide;
  // The opening scene gives way to the products as soon as something is asked for.
  const opening = isEverything(look), view = page ? viewOf(look, page.views) : null;
  const title = look.q ? `Results for “${look.q}”` : look.scope === 'all' ? 'Whole catalogue' : view ? VIEW[view]?.label ?? 'Products' : opening ? 'What needs attention' : 'Compared products';
  const filters = () => { const f = document.querySelector<HTMLElement>('#filters button'); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } else setSheet(true); };

  return (
    <Shell wide>
      <div className={docked ? 'docked pr-[596px]' : ''}>
        <div className="mb-3 flex items-start gap-2 md:mb-4 md:gap-3">
          <Finder look={look} facets={page?.facets} onLook={go} canCompare={canDo(me, 'catalog:compare')} />
          <div className="flex flex-none gap-2">
            {canDo(me, 'import:run') && <button type="button" onClick={() => setImporting(true)} aria-label="Import a sheet" className="btn btn-line !min-h-[56px] max-md:w-14 max-md:!px-0"><Upload size={19} aria-hidden /><span className="max-md:hidden">Import</span></button>}
            {canDo(me, 'export:run') && <button type="button" onClick={() => setExporting(true)} aria-label="Export comparisons" className="btn btn-line !min-h-[56px] max-md:w-14 max-md:!px-0"><Download size={19} aria-hidden /><span className="max-md:hidden">Export</span></button>}
          </div>
        </div>
        <div className="mb-4 md:mb-6"><Views page={page} look={look} saved={saved} catalogue={stats?.products || null} onLook={go} /></div>

        {opening && <Stage stats={stats} onOpen={setOpenId} version={version} />}
        {opening && <RecentSearches onOpen={setOpenId} version={version} />}
        <Results list={list} title={title} onOpen={setOpenId} currentId={docked ? openId : null} firstView="grid" viewKey="pl-view" showPanel={!docked} saved={saved} onSaved={save} sheet={sheet} onSheet={setSheet} />
        <Shortcuts look={look} page={page} onLook={go} onFilters={filters} />
      </div>

      {docked && <aside aria-label="Comparison" className="fixed bottom-0 right-0 top-0 z-20 w-[560px] overflow-y-auto border-l border-line bg-ground">{panel}</aside>}
      {panel && !wide && <Window title="Comparison" onClose={close} side hideTitle>{panel}</Window>}
      {exporting && <ExportModal onClose={() => setExporting(false)} {...asExport(look, page?.facets)} />}
      {/* A finished import can add thousands of comparisons, so everything is read again. */}
      {importing && <ImportModal onClose={() => setImporting(false)} onFinished={() => { setVersion((v) => v + 1); read(1); }} />}
    </Shell>
  );
}

export default function Home() {
  return <Suspense><Catalogue /></Suspense>;
}
