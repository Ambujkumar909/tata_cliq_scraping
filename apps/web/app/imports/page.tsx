'use client';
import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, RotateCcw, Square } from 'lucide-react';
import { api } from '@/lib/api';
import type { ImportJob } from '@/lib/types';
import { errorFrom } from '@/lib/messages';
import { canDo, useMe } from '@/lib/me';
import { DataFiles } from '@/components/DataFiles';
import { ImportModal } from '@/components/ImportModal';
import { canResume, hasResults, ImportProgress, importStatus, isLive, leftOf } from '@/components/ImportProgress';
import { NoAccess, PageHead, Shell, whenIn } from '@/components/Shell';
import { Busy, Empty, Notice, Segments } from '@/components/ui';

export default function ImportsPage() {
  const me = useMe();
  const canRun = canDo(me, 'import:run');
  const [tab, setTab] = useState<'sheets' | 'data'>('sheets');
  const [jobs, setJobs] = useState<ImportJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => api.importJobs(100).then((r) => setJobs(r.jobs)).catch((e) => setError(errorFrom(e, 'Your imports could not be loaded. Please try again.'))), []);
  useEffect(() => { if (!me || canDo(me, 'import:read')) load(); }, [load, me]);
  // Read again only while something is running: an idle list costs nothing.
  const live = jobs?.some(isLive);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [live, load]);

  const mine = (j: ImportJob) => !j.createdBy || j.createdBy === me?.user.id;
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await load(); } catch (e) { setError(errorFrom(e)); } };

  if (me && !canDo(me, 'import:read')) return <Shell><NoAccess /></Shell>;
  return (
    <Shell>
      <PageHead title="Imports" actions={canRun && tab === 'sheets' && <button type="button" onClick={() => setAdding(true)} className="btn btn-main">Import a sheet</button>}>
        {canDo(me, 'import:all') ? 'Every sheet compared in this workspace, newest first.' : 'Every sheet you have compared, newest first.'} A download always holds the latest saved results, with reviewers’ decisions in it.
      </PageHead>
      <div className="mb-6"><Segments label="Show" value={tab} onChange={setTab} options={[{ value: 'sheets', label: 'Compared sheets' }, { value: 'data', label: 'Ajio details' }]} /></div>

      {tab === 'data' ? <DataFiles /> : (
        <>
          {error && <Notice>{error}</Notice>}
          {!jobs && !error && <div className="grid gap-4">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-52 rounded-lg" />)}</div>}
          {jobs && !jobs.length && (
            <Empty icon={<FileSpreadsheet size={26} aria-hidden />} title="No imports yet" action={canRun && <button type="button" onClick={() => setAdding(true)} className="btn btn-main">Import a sheet</button>}>Upload a sheet of Tata CLiQ links to compare them all at once. Its results stay here.</Empty>
          )}
          <ul className="grid gap-4">
            {jobs?.map((j) => {
              const s = importStatus(j), running = isLive(j), left = leftOf(j);
              return (
                <li key={j.id} className="card p-5 md:p-6">
                  <div className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
                    <div className="min-w-0">
                      <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[18px]"><span className="min-w-0 break-words">{j.filename}</span><span className={`chip ${s.tone}`}>{running && <Busy size={13} />}{s.label}</span></h2>
                      <p className="mt-1 text-[14px] text-soft">Started {whenIn(j.createdAt)}{j.finishedAt && !running ? `, ended ${whenIn(j.finishedAt)}` : ''}{!mine(j) && j.createdByName ? `, by ${j.createdByName}` : ''}{j.duplicates ? <span className="num">. {j.duplicates.toLocaleString('en-IN')} repeated rows merged</span> : null}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {running && canRun && mine(j) && <button type="button" onClick={() => act(() => api.importCancel(j.id))} className="btn btn-line"><Square size={15} aria-hidden />Stop</button>}
                      {canResume(j) && left > 0 && canRun && mine(j) && <button type="button" onClick={() => act(() => api.importResume(j.id))} className="btn btn-line"><RotateCcw size={16} aria-hidden />Resume, {left.toLocaleString('en-IN')} left</button>}
                      {hasResults(j) && canDo(me, 'export:run') && <a href={api.importExportUrl(j.id)} className="btn btn-main"><Download size={18} aria-hidden />{running ? 'Download so far' : 'Download'}</a>}
                    </div>
                  </div>
                  <ImportProgress job={j} />
                </li>
              );
            })}
          </ul>
        </>
      )}
      {adding && <ImportModal onClose={() => { setAdding(false); load(); }} onFinished={load} />}
    </Shell>
  );
}
