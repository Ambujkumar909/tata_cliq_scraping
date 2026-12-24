'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download } from 'lucide-react';
import { asExport, keepViews, savedViews, viewOf, VIEW, type SavedView } from '@/lib/browse';
import { useBrowse } from '@/lib/useBrowse';
import { canDo, useMe } from '@/lib/me';
import { ExportModal } from '@/components/ExportModal';
import { Finder } from '@/components/Finder';
import { PageHead, Shell } from '@/components/Shell';
import { Results } from '@/components/browse/Results';
import { Shortcuts } from '@/components/browse/Shortcuts';
import { Views } from '@/components/browse/Views';

/**
 * Every comparison made so far, products added by link included. The same list
 * and filters as the catalogue, read newest first, each row opening its report.
 */
function Reports() {
  const me = useMe();
  const router = useRouter();
  const list = useBrowse('pl-reports', 'newest');
  const { look, page, go } = list;
  const [exporting, setExporting] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [saved, setSaved] = useState<SavedView[]>([]);
  const user = me?.user.id;
  useEffect(() => { if (user) setSaved(savedViews(user)); }, [user]);
  const save = (v: SavedView[]) => { setSaved(v); if (user) keepViews(user, v); };
  const view = page ? viewOf(look, page.views) : null;
  const filters = () => { const f = document.querySelector<HTMLElement>('#filters button'); if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); } else setSheet(true); };

  return (
    <Shell wide>
      <PageHead title="Saved reports" actions={canDo(me, 'export:run') && <button type="button" onClick={() => setExporting(true)} className="btn btn-main"><Download size={18} aria-hidden /> Export</button>}>
        Every comparison made so far, the latest first. Opening one older than a day reads its prices again.
      </PageHead>
      <div className="mb-3 flex md:mb-4"><Finder look={look} facets={page?.facets} onLook={go} canCompare={canDo(me, 'catalog:compare')} /></div>
      <Views page={page} look={look} saved={saved} onLook={go} />
      <Results list={list} title={look.q ? `Results for “${look.q}”` : (view && VIEW[view]?.label) || 'Reports'} onOpen={(id) => router.push(`/report/${id}`)} firstView="list" viewKey="pl-reports-view" saved={saved} onSaved={save} sheet={sheet} onSheet={setSheet} />
      <Shortcuts look={look} page={page} onLook={go} onFilters={filters} />
      {exporting && <ExportModal onClose={() => setExporting(false)} {...asExport(look, page?.facets)} />}
    </Shell>
  );
}

export default function ReportsPage() {
  return <Suspense><Reports /></Suspense>;
}
