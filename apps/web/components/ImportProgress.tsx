'use client';
/** How an import stands, drawn the same way in the import window and on the imports page. */
import { ChevronDown } from 'lucide-react';
import type { ImportJob } from '@/lib/types';
import { plain, presentable } from '@/lib/messages';
import { SHOP, SHOPS } from '@/lib/price';

export const isLive = (j: ImportJob) => j.status === 'running' || j.status === 'queued';
export const canResume = (j: ImportJob) => j.status === 'cancelled' || j.status === 'paused' || j.status === 'failed';
export const leftOf = (j: ImportJob) => j.pending ?? j.remaining ?? Math.max(0, j.total - j.done);
/** Products with a result worth downloading. */
export const hasResults = (j: ImportJob) => j.matched + (j.review ?? 0) + j.noMatch + (j.notChecked ?? 0) > 0;
/** Every product is compared, but a shop cut some answers short: those are asked for again. */
export const isRechecking = (j: ImportJob) => isLive(j) && j.total > 0 && j.done >= j.total;
const STATUS: Record<string, { label: string; tone: string }> = {
  running: { label: 'Running', tone: 'tone-none' }, queued: { label: 'Waiting to start', tone: 'tone-none' }, paused: { label: 'Paused', tone: 'tone-warn' },
  done: { label: 'Finished', tone: 'tone-win' }, cancelled: { label: 'Stopped', tone: 'tone-warn' }, failed: { label: 'Interrupted', tone: 'tone-lose' },
};
export const importStatus = (j: ImportJob) => (isRechecking(j) ? { label: 'Checking again', tone: 'tone-none' } : STATUS[j.status] ?? { label: 'Not available', tone: 'tone-none' });

export function duration(seconds: number) {
  if (seconds < 60) return 'under a minute';
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** How complete the finished import is: each detail, shop by shop. */
function Filled({ data }: { data: NonNullable<ImportJob['completeness']> }) {
  const shops = SHOPS.filter((s) => (data.sites[s]?.products ?? 0) > 0);
  if (!shops.length) return null;
  const fields = Object.entries(data.sites[shops[0]]!.fields);
  return (
    <details className="group mt-4 border-t border-line pt-2">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-[15px] font-semibold">How complete the details are<ChevronDown size={17} className="text-mute transition-transform group-open:rotate-180" aria-hidden /></summary>
      <div className="scroll-x"><table className="num w-full text-[14px]">
        <thead><tr className="text-left text-soft"><th scope="col" className="py-2 pr-4 font-semibold">Detail</th>{shops.map((s) => <th key={s} scope="col" className="px-3 py-2 text-right font-semibold">{SHOP[s].name}</th>)}</tr></thead>
        <tbody>{fields.map(([key, f]) => (
          <tr key={key} className="border-t border-line"><th scope="row" className="py-2 pr-4 text-left font-normal">{f.label}</th>
            {shops.map((s) => { const x = data.sites[s]!.fields[key]; return <td key={s} className="whitespace-nowrap px-3 py-2 text-right">{x ? `${x.filled.toLocaleString('en-IN')} of ${data.sites[s]!.products.toLocaleString('en-IN')}` : 'Not read'}{x?.otherSource ? <span className="block text-[13px] text-mute">{x.otherSource.toLocaleString('en-IN')} more from another listing</span> : null}</td>; })}</tr>
        ))}</tbody>
      </table></div>
    </details>
  );
}

export function ImportProgress({ job }: { job: ImportJob }) {
  const parts = [
    { n: job.matched, label: 'Matched', colour: 'var(--act)' },
    { n: job.review ?? 0, label: 'Waiting for review', colour: 'var(--warn)' },
    { n: job.noMatch, label: 'No match', colour: 'var(--edge)' },
    { n: job.notChecked ?? 0, label: 'Not checked', colour: 'color-mix(in srgb, var(--edge) 50%, transparent)' },
    { n: job.failed, label: 'Not on Tata CLiQ', colour: 'color-mix(in srgb, var(--warn) 45%, transparent)' },
  ];
  const n = (x: number) => x.toLocaleString('en-IN');
  const said = isRechecking(job)
    ? `All ${n(job.total)} compared. ${job.rechecking ? n(job.rechecking) : 'Some'} did not get a full answer and ${job.rechecking === 1 ? 'is' : 'are'} being checked again.`
    : `${n(job.done)} of ${n(job.total)} products${job.etaSeconds != null && isLive(job) ? `, about ${duration(job.etaSeconds)} left` : ''}`;
  return (
    <div>
      <div className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-sunk" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.done}>
        {parts.filter((p) => p.n > 0).map((p) => <span key={p.label} className="transition-[width] duration-700" style={{ width: `${(p.n / Math.max(1, job.total)) * 100}%`, background: p.colour }} />)}
      </div>
      <p className="num mt-2 text-[14px] text-soft">{said}</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
        {parts.map((p) => (
          <div key={p.label}>
            <dd className={`price text-[22px] ${p.n ? '' : 'text-mute'}`}>{n(p.n)}</dd>
            <dt className="flex items-center gap-1.5 text-[13px] text-soft"><span aria-hidden className="h-2 w-2 flex-none rounded-full" style={{ background: p.colour }} />{p.label}</dt>
          </div>
        ))}
      </dl>
      {job.note && <p className="mt-4 text-[14px] text-warn">{plain(job.note, 'This import is paused. Resume it to continue.')}{job.status === 'paused' && job.resumesAt ? ` It goes on by itself at ${new Date(job.resumesAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.` : ''}</p>}
      {job.warnings?.filter((w) => presentable(w.message)).map((w) => <p key={w.code} className="mt-4 text-[14px] text-warn">{w.message}</p>)}
      {job.error && <p className="mt-4 text-[14px] text-lose">{plain(job.error, 'This import was interrupted. Resume it to continue.')}</p>}
      {job.completeness && <Filled data={job.completeness} />}
    </div>
  );
}
