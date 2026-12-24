'use client';
/**
 * Comparing a whole sheet: choose the file, see what was understood, then
 * start. The check in the middle is there because a long sheet is hours of
 * work, and a wrong file should cost a press, not an afternoon.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Download, RotateCcw, Square } from 'lucide-react';
import { api } from '@/lib/api';
import { canDo, useMe } from '@/lib/me';
import { errorFrom, plain, presentable } from '@/lib/messages';
import type { ImportJob, ImportPreview, ImportRow } from '@/lib/types';
import { FileDrop } from './FileDrop';
import { canResume, duration, hasResults, ImportProgress, importStatus, isLive, leftOf } from './ImportProgress';
import { Busy, Notice, Window } from './ui';

// Measured on uncached products; only used to say roughly how long a sheet takes.
const SECONDS_EACH = 1.6;
const TITLE: Record<string, string> = { running: 'Comparing your sheet', queued: 'Starting', paused: 'Import paused', done: 'Import finished', cancelled: 'Import stopped', failed: 'Import interrupted' };

export function ImportModal({ onClose, onFinished }: { onClose: () => void; onFinished?: () => void }) {
  const me = useMe();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [failed, setFailed] = useState<ImportRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const told = useRef(false);

  const choose = useCallback(async (f: File) => {
    setFile(f); setPreview(null); setError(null); setBusy(true);
    try { setPreview(await api.importPreview(f)); } catch (e) { setError(errorFrom(e, 'That file could not be read. Please try again.')); } finally { setBusy(false); }
  }, []);
  const act = async (fn: () => Promise<ImportJob>, fallback: string) => {
    setBusy(true); setError(null);
    try { setJob(await fn()); } catch (e) { setError(errorFrom(e, fallback)); } finally { setBusy(false); }
  };

  const live = job ? isLive(job) : false;
  useEffect(() => {
    if (!job || !live) return undefined;
    // A missed answer is asked for again at the next turn.
    const t = setInterval(() => { api.importJob(job.id).then(setJob).catch(() => {}); }, 1000);
    return () => clearInterval(t);
  }, [job, live]);

  // Told once when the run ends, so the page behind picks up the new comparisons.
  useEffect(() => {
    if (!job || live || told.current) return;
    told.current = true;
    onFinished?.();
    api.importJob(job.id, { items: true, pageSize: 200, filter: 'failed' }).then((j) => setFailed(j.rows?.items ?? [])).catch(() => {});
  }, [job, live, onFinished]);

  const n = (x: number) => x.toLocaleString('en-IN');
  return (
    <Window title={job ? TITLE[job.status] ?? 'Import' : 'Import a sheet'} onClose={onClose} width={660}>
      <div className="px-5 pb-7 md:px-7">
        {!job ? (
          <>
            <p className="mb-5 text-soft">Every Tata CLiQ link in the file is compared with Myntra and Ajio.</p>
            <FileDrop file={file} busy={busy && !preview} onFile={choose} hint="Excel or CSV. Links can be in any column, on any sheet." />
            {error && <Notice className="mt-4">{error}</Notice>}
            {preview ? (
              <div className="mt-5">
                <p className="display num text-[34px]">{n(preview.total)} {preview.total === 1 ? 'product' : 'products'} found</p>
                <p className="num mt-1 text-soft">From {n(preview.rowsScanned)} rows{preview.duplicates ? `, with ${n(preview.duplicates)} repeated ${preview.duplicates === 1 ? 'link' : 'links'} merged` : ''}.{preview.withHints ? ` ${n(preview.withHints)} also name a Myntra or Ajio page, which is checked against our match.` : ''}</p>
                {preview.warnings?.filter((w) => presentable(w.message)).map((w) => <p key={w.code} className="tone-warn mt-3 rounded px-4 py-3 text-[15px]">{w.message}</p>)}
                <p className="mt-3 text-[15px] text-soft">It takes roughly {duration(Math.round(preview.total * SECONDS_EACH))}. You can close this window while it runs.</p>
                <button type="button" onClick={() => act(() => api.importStart(file!), 'The import did not start. Please try again.')} disabled={busy} className="btn btn-main mt-5 w-full">{busy ? <Busy /> : null}Compare {n(preview.total)} {preview.total === 1 ? 'product' : 'products'}{!busy && <ArrowRight size={18} aria-hidden />}</button>
              </div>
            ) : (
              <p className="mt-4 text-[15px] text-soft">Your own sheet will usually work as it is. If you prefer, <a href={api.importTemplateUrl()} className="font-semibold text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">start from the template</a>.</p>
            )}
          </>
        ) : (
          <>
            <p className="mb-5 flex flex-wrap items-center gap-2 text-soft"><span className={`chip ${importStatus(job).tone}`}>{importStatus(job).label}</span><span className="min-w-0 break-words">{job.filename}</span></p>
            <ImportProgress job={job} />
            {job.hintAgreed + job.hintDisagreed > 0 && <p className="mt-4 text-[15px] text-soft">Where your sheet named the other shop’s page, our match agreed on <b className="num text-ink">{n(job.hintAgreed)}</b> and differed on <b className="num text-ink">{n(job.hintDisagreed)}</b>.</p>}
            {error && <Notice className="mt-4">{error}</Notice>}
            {failed && failed.length > 0 && (
              <details className="mt-5 rounded-lg bg-sunk px-4">
                <summary className="flex min-h-[48px] cursor-pointer items-center font-semibold">{failed.length} {failed.length === 1 ? 'link' : 'links'} could not be compared</summary>
                <ul className="max-h-52 overflow-y-auto pb-3 text-[14px] text-soft">{failed.map((r) => <li key={r.id} className="py-1"><span className="num font-semibold text-ink">{r.sheet}, row {r.row}</span>: {plain(r.error, 'this product could not be read.')}</li>)}</ul>
              </details>
            )}
            <div className="mt-6 flex flex-wrap gap-2">
              {!live && hasResults(job) && canDo(me, 'export:run') && <a href={api.importExportUrl(job.id)} className="btn btn-main"><Download size={18} aria-hidden />Download results</a>}
              {live && <button type="button" disabled={busy} onClick={() => act(() => api.importCancel(job.id), 'The import could not be stopped. Please try again.')} className="btn btn-line"><Square size={15} aria-hidden />Stop</button>}
              {canResume(job) && leftOf(job) > 0 && <button type="button" disabled={busy} onClick={() => { told.current = false; act(() => api.importResume(job.id), 'The import could not be resumed. Please try again.'); }} className="btn btn-line"><RotateCcw size={16} aria-hidden />Resume, {n(leftOf(job))} left</button>}
              <span className="ml-auto flex gap-1"><Link href="/imports" className="btn btn-bare">All imports</Link><button type="button" onClick={onClose} className="btn btn-bare">{live ? 'Keep running' : 'Close'}</button></span>
            </div>
          </>
        )}
      </div>
    </Window>
  );
}
