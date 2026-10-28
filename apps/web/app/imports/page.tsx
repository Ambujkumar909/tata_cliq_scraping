'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { ArrowLeft, History, Download, RotateCcw, Square, FileSpreadsheet, Loader2, CheckCircle2, AlertCircle, PauseCircle } from 'lucide-react';
import { api } from '@/lib/api';
import type { ImportJob } from '@/lib/types';
import { Logo } from '@/components/ui';
import { ThemeToggle } from '@/components/ThemeToggle';
import { UserMenu, useMe, canDo, when } from '@/components/auth/chrome';

const STATUS = {
  running: { label: 'Running', tone: 'bg-ajio/10 text-ajio dark:text-ajio-soft', icon: Loader2 },
  queued: { label: 'Queued', tone: 'bg-ajio/10 text-ajio dark:text-ajio-soft', icon: Loader2 },
  done: { label: 'Finished', tone: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', icon: CheckCircle2 },
  cancelled: { label: 'Stopped', tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-300', icon: PauseCircle },
  failed: { label: 'Failed', tone: 'bg-rose-500/10 text-rose-700 dark:text-rose-300', icon: AlertCircle },
} as const;

function Count({ label, value, tone = 'text-slate-900 dark:text-white' }: { label: string; value: number; tone?: string }) {
  return (
    <div>
      <div className={`font-display text-lg font-bold tabular-nums ${tone}`}>{value.toLocaleString('en-IN')}</div>
      <div className="text-[11px] text-slate-500 dark:text-white/45">{label}</div>
    </div>
  );
}

export default function ImportsPage() {
  const me = useMe();
  const [jobs, setJobs] = useState<ImportJob[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.importJobs(100).then((r) => setJobs(r.jobs)).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  // Refresh only while something is still running: an idle list costs nothing.
  const live = jobs?.some((j) => j.status === 'running' || j.status === 'queued');
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [live, load]);

  const mine = (j: ImportJob) => !j.createdBy || j.createdBy === me?.user.id;
  const act = async (fn: () => Promise<unknown>) => { setError(null); try { await fn(); await load(); } catch (e) { setError((e as Error).message); } };

  return (
    <main className="mx-auto max-w-5xl px-4 pb-20 pt-6 sm:px-6">
      <nav className="mb-8 flex items-center justify-between">
        <Link href="/" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cliq/40"><Logo /></Link>
        <div className="flex items-center gap-2">
          <Link href="/" className="flex items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900 dark:bg-white/[0.06] dark:text-white/70 dark:hover:bg-white/[0.12] dark:hover:text-white">
            <ArrowLeft size={13} /> Back to catalog
          </Link>
          <ThemeToggle />
          <UserMenu />
        </div>
      </nav>

      <header className="mb-6">
        <h1 className="flex items-center gap-2.5 font-display text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
          <History size={26} className="text-cliq" /> Imports
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-white/50">
          {canDo(me, 'import:all') ? 'Every sheet run in this workspace, newest first.' : 'Every sheet you have run, newest first.'}{' '}
          Download a run&apos;s Excel again at any time. It is built from the latest saved results, so it always reflects reviewer decisions made since.
        </p>
      </header>

      {error && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-200">{error}</div>}

      {!jobs && <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-28 rounded-2xl" />)}</div>}

      {jobs && !jobs.length && (
        <div className="glass rounded-3xl px-6 py-16 text-center">
          <FileSpreadsheet size={32} className="mx-auto text-slate-300 dark:text-white/25" />
          <h2 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-white">No imports yet</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-white/50">Upload a sheet of Tata CLIQ links from the catalog page; it will be listed here with its Excel.</p>
          <Link href="/" className="mt-6 inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-cliq to-myntra px-5 text-sm font-semibold text-white">Go to the catalog</Link>
        </div>
      )}

      <ul className="space-y-3">
        {jobs?.map((j, i) => {
          const s = STATUS[j.status as keyof typeof STATUS] ?? STATUS.failed;
          const Icon = s.icon;
          const pct = j.total ? Math.round((j.done / j.total) * 100) : 0;
          const pending = j.pending ?? Math.max(0, j.total - j.done);
          const running = j.status === 'running' || j.status === 'queued';
          // Every listing compared, but a platform limited us mid-search: the job re-checks those after a cooldown.
          const rechecking = running && j.total > 0 && j.done >= j.total;
          return (
            <motion.li key={j.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.03 }} className="glass rounded-2xl p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet size={18} className="shrink-0 text-emerald-600" />
                    <h2 className="truncate font-semibold text-slate-900 dark:text-white" title={j.filename}>{j.filename}</h2>
                    <span className={`chip ${s.tone}`}><Icon size={12} className={running ? 'animate-spin' : ''} />{rechecking ? 'Re-checking' : s.label}</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 dark:text-white/45">
                    Started {when(j.createdAt)}{j.finishedAt && !running ? ` · finished ${when(j.finishedAt)}` : ''}
                    {!mine(j) && j.createdByName ? ` · by ${j.createdByName}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {running && canDo(me, 'import:run') && mine(j) && (
                    <button onClick={() => act(() => api.importCancel(j.id))} className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-white/80 dark:hover:bg-white/[0.06]">
                      <Square size={13} /> Stop
                    </button>
                  )}
                  {j.status === 'cancelled' && pending > 0 && canDo(me, 'import:run') && mine(j) && (
                    <button onClick={() => act(() => api.importResume(j.id))} className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:text-white/80 dark:hover:bg-white/[0.06]">
                      <RotateCcw size={13} /> Resume {pending.toLocaleString('en-IN')} left
                    </button>
                  )}
                  {j.matched + j.noMatch > 0 && canDo(me, 'export:run') && (
                    <a href={api.importExportUrl(j.id)} className="flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-sm font-semibold text-white transition hover:bg-emerald-700">
                      <Download size={14} /> {running ? 'Download so far' : 'Download Excel'}
                    </a>
                  )}
                </div>
              </div>

              {running && (
                <div className="mt-4">
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                    <div className="h-full rounded-full bg-gradient-to-r from-cliq to-ajio transition-[width] duration-700" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-1.5 text-xs text-slate-500 dark:text-white/45">
                    {rechecking
                      ? `All ${j.total.toLocaleString('en-IN')} listings compared. Myntra limited our requests, so ${j.rechecking || 'some'} listing${j.rechecking === 1 ? ' is' : 's are'} being re-checked after a short cooldown (at most 20 minutes). The results so far can be downloaded now.`
                      : `${j.done.toLocaleString('en-IN')} of ${j.total.toLocaleString('en-IN')} listings · ${pct}%`}
                  </div>
                </div>
              )}

              <div className="mt-4 grid grid-cols-3 gap-4 border-t border-slate-100 pt-4 dark:border-white/[0.06] sm:grid-cols-5">
                <Count label="Listings" value={j.total} />
                <Count label="Matched" value={j.matched} tone="text-emerald-600 dark:text-emerald-400" />
                <Count label="No match" value={j.noMatch} />
                <Count label="Not on Tata CLIQ" value={j.failed} tone="text-slate-500 dark:text-white/50" />
                <Count label="Duplicate rows" value={j.duplicates ?? 0} tone="text-slate-500 dark:text-white/50" />
              </div>
              {j.error && <p className="mt-3 text-xs text-rose-600 dark:text-rose-300">{j.error}</p>}
            </motion.li>
          );
        })}
      </ul>
    </main>
  );
}
