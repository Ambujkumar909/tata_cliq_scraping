'use client';
/** What PriceLens does by itself: when each job last ran, what it changed, and when it runs next. */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, CirclePause, CircleSlash, TriangleAlert } from 'lucide-react';
import { api } from '@/lib/api';
import type { AutoJob, AutoKey, AutoRun, Automation } from '@/lib/types';
import { errorFrom, pauseReason } from '@/lib/messages';
import { PageHead, Shell, when } from '@/components/Shell';
import { Busy, Notice } from '@/components/ui';

const JOB: Record<AutoKey, { name: string; does: string; changed: string }> = {
  prices: { name: 'Prices', does: 'Reads the price of every compared product again.', changed: 'prices changed' },
  matches: { name: 'Matches', does: 'Looks again for products that had no confirmed match.', changed: 'new results' },
  charts: { name: 'Size charts', does: 'Finds the charts that are still missing.', changed: 'charts added' },
};
const RESULT = { done: 'Finished', partial: 'Partly finished', failed: 'Did not finish' } as const;
const n = (x: number) => x.toLocaleString('en-IN');

/** "Today at 9:40 pm", for a moment still to come. */
function at(iso: string) {
  const d = new Date(iso), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (d.getTime() <= Date.now() + 60_000) return 'In a moment';
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return `${days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} at ${time}`;
}
const outcome = (key: AutoKey, r: AutoRun) => (!r.checked ? 'Nothing was due' : [`${n(r.checked)} checked`, r.updated ? `${n(r.updated)} ${JOB[key].changed}` : 'nothing changed', r.review ? `${n(r.review)} sent to review` : null].filter(Boolean).join(', '));

function State({ j }: { j: AutoJob }) {
  if (j.state === 'running') return <span className="inline-flex items-center gap-2 text-[15px] font-semibold"><Busy size={16} />{j.progress ? `${n(j.progress.done)} of ${n(j.progress.total)}` : 'Running'}</span>;
  if (j.state === 'paused') return <span className="inline-flex items-center gap-2 text-[15px] font-semibold text-warn"><CirclePause size={17} aria-hidden />Paused</span>;
  if (j.state === 'off') return <span className="inline-flex items-center gap-2 text-[15px] font-semibold text-soft"><CircleSlash size={16} aria-hidden />Off</span>;
  if (j.lastRun?.result === 'failed') return <span className="inline-flex items-center gap-2 text-[15px] font-semibold text-warn"><TriangleAlert size={16} aria-hidden />Last run did not finish</span>;
  return <span className="inline-flex items-center gap-2 text-[15px] font-semibold text-win"><Check size={17} aria-hidden />On schedule</span>;
}

function Job({ j }: { j: AutoJob }) {
  const { name, does } = JOB[j.key], done = j.progress ? Math.round((j.progress.done / Math.max(1, j.progress.total)) * 100) : null;
  return (
    <li className="p-5 md:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h2 className="title-2">{name}</h2><State j={j} /></div>
      <p className="mt-1 text-soft">{does}</p>
      {done != null && j.state !== 'off' && <div role="progressbar" aria-label={`${name}, progress`} aria-valuenow={done} aria-valuemin={0} aria-valuemax={100} className="mt-4 h-1.5 overflow-hidden rounded-full bg-sunk"><span className="block h-full rounded-full bg-act transition-[width] duration-500" style={{ width: `${done}%` }} /></div>}
      {j.paused && <p className="tone-warn mt-4 rounded px-4 py-3 text-[15px]">{pauseReason(j.paused.reason, j.paused.shop)} It tries again by itself, so there is nothing to do.</p>}
      <dl className="mt-5 grid gap-x-10 gap-y-4 text-[15px] md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div><dt className="text-[14px] text-mute">Last run</dt><dd className="num mt-0.5">{j.lastRun ? <><span className="font-semibold">{when(j.lastRun.finishedAt)}</span><span className="block text-soft">{outcome(j.key, j.lastRun)}</span></> : 'Not run yet'}</dd></div>
        <div><dt className="text-[14px] text-mute">{j.paused ? 'Tries again' : 'Next run'}</dt><dd className="num mt-0.5 font-semibold">{j.state === 'off' ? 'Not scheduled' : j.state === 'running' ? 'Running now' : j.nextRunAt ? at(j.nextRunAt) : 'In a moment'}</dd></div>
      </dl>
    </li>
  );
}

function title(jobs: AutoJob[]) {
  if (jobs.every((j) => j.state === 'off')) return 'Automatic updates are off';
  const paused = jobs.filter((j) => j.state === 'paused').length, on = jobs.find((j) => j.state === 'running');
  if (paused) return paused === 1 ? '1 update is paused' : `${paused} updates are paused`;
  if (on) return on.key === 'prices' ? 'Prices are being read' : on.key === 'matches' ? 'Looking for new matches' : 'Finding size charts';
  return 'Everything is up to date';
}

export default function UpdatesPage() {
  const [data, setData] = useState<Automation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.automation().then((d) => { setData(d); setError(null); }).catch((e) => setError(errorFrom(e, 'The updates could not be loaded. Please try again.'))), []);
  const running = data?.jobs.some((j) => j.state === 'running');
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, running ? 5_000 : 60_000);
    return () => clearInterval(t);
  }, [load, running]);

  return (
    <Shell>
      <PageHead title={data ? title(data.jobs) : 'Updates'} actions={<Link href="/review" className="btn btn-line">Open review</Link>}>
        PriceLens does this by itself. Anything it cannot settle goes to review.
      </PageHead>
      {error && <Notice>{error}</Notice>}
      {!data && !error && <div className="skeleton h-[480px] rounded-lg" />}
      {data && (
        <>
          <ul className="card divide-y divide-line">{data.jobs.map((j) => <Job key={j.key} j={j} />)}</ul>
          {data.history.length > 0 && (
            <section aria-labelledby="runs" className="mt-10">
              <h2 id="runs" className="title-2 mb-4">Earlier runs</h2>
              <ul className="divide-y divide-line border-y border-line">
                {data.history.map((r) => (
                  <li key={`${r.key}${r.startedAt}`} className="num grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-0.5 py-3 text-[15px] md:grid-cols-[130px_minmax(0,1fr)_150px_130px] md:items-baseline">
                    <span className="font-semibold">{JOB[r.key].name}</span>
                    <span className="text-soft max-md:order-3 max-md:col-span-2">{outcome(r.key, r)}</span>
                    <span className={`max-md:order-4 max-md:hidden ${r.result === 'done' ? 'text-soft' : 'font-semibold text-warn'}`}>{RESULT[r.result]}</span>
                    <span className="text-mute md:text-right">{when(r.finishedAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Shell>
  );
}
