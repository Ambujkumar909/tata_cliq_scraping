'use client';
/**
 * Ajio details that arrive as a file: from a brand (fabric, fit, size chart) or
 * from a data supplier (price, stock, rating). A file is read and explained
 * first, saved on a second press, and can be taken back.
 */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Download, FileSpreadsheet, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { canDo, useMe } from '@/lib/me';
import { errorFrom, plain } from '@/lib/messages';
import { inr } from '@/lib/format';
import type { DataConflicts, DataFile, DataFileCheck, DataFileKind } from '@/lib/types';
import { FileDrop } from './FileDrop';
import { whenIn } from './Shell';
import { Busy, Empty, Notice, Segments, Window } from './ui';

const n = (x: number) => x.toLocaleString('en-IN');
const plural = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;
const value = (field: string, v: unknown) => (v == null ? 'nothing' : Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'in stock' : 'out of stock')
  : typeof v === 'number' ? (/price|mrp/i.test(field) ? inr(v) : /discount/i.test(field) ? `${Math.round(v)}%` : String(v)) : String(v));

function List({ title, items, tone }: { title: string; items: string[]; tone?: string }) {
  if (!items.length) return null;
  return (
    <details className="mt-3 rounded-lg bg-sunk px-4">
      <summary className={`flex min-h-[48px] cursor-pointer items-center text-[15px] font-semibold ${tone ?? ''}`}>{title}</summary>
      <ul className="max-h-60 overflow-y-auto pb-3 text-[14px] text-soft">{items.map((t, i) => <li key={i} className="num py-1">{t}</li>)}</ul>
    </details>
  );
}

function AddFile({ onClose, onSaved }: { onClose: () => void; onSaved: (text: string) => void }) {
  const [kind, setKind] = useState<DataFileKind>('brand');
  const [source, setSource] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<DataFileCheck | null>(null);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reset = () => { setFile(null); setCheck(null); setError(null); };

  const read = async (f: File) => {
    setFile(f); setCheck(null); setError(null); setBusy('reading');
    try { setCheck(await api.sendDataFile(f, kind, source.trim(), false)); } catch (e) { setError(errorFrom(e, 'That file could not be read. Please try again.')); } finally { setBusy(null); }
  };
  const save = async () => {
    if (!file) return;
    setBusy('saving'); setError(null);
    try { const r = await api.sendDataFile(file, kind, source.trim(), true); onSaved(`Saved ${plural(r.accepted, 'row')} from ${r.filename}.`); }
    catch (e) { setError(errorFrom(e, 'The file was not saved. Please try again.')); setBusy(null); }
  };
  const needsName = kind === 'supplier' && !source.trim();
  return (
    <Window title="Add Ajio details" onClose={onClose} width={680}>
      <div className="px-5 pb-7 md:px-7">
        <Segments label="Who the file is from" value={kind} onChange={(k) => { setKind(k); reset(); }} options={[{ value: 'brand', label: 'From a brand' }, { value: 'supplier', label: 'From a data supplier' }]} />
        <p className="mt-3 text-soft">{kind === 'brand' ? 'Fabric, fit, wash care and size charts, in the brand’s own words.' : 'Prices, stock, sizes and ratings, each row with the time it was read.'} <a href={api.dataTemplateUrl(kind)} className="whitespace-nowrap font-semibold text-ink underline decoration-edge underline-offset-4 hover:decoration-ink">Download the blank form</a></p>
        {kind === 'supplier' && <label className="mt-4 block text-[15px] font-semibold">Supplier’s name<input value={source} maxLength={60} onChange={(e) => { setSource(e.target.value); setCheck(null); setFile(null); }} className="field mt-1.5 font-normal" /><span className="mt-1.5 block text-[14px] font-normal text-mute">Shown beside every value from this file.</span></label>}
        <div className={`mt-5 ${needsName ? 'pointer-events-none opacity-50' : ''}`} aria-disabled={needsName}><FileDrop file={file} busy={busy === 'reading'} onFile={(f) => { if (!needsName) read(f); }} hint={needsName ? 'Add the supplier’s name first' : 'Excel or CSV'} /></div>
        {error && <Notice className="mt-4">{error}</Notice>}
        {check && (
          <div className="mt-6">
            <p className="display num text-[30px]">{plural(check.accepted, 'row')} ready to save</p>
            <p className="num mt-1 text-soft">Out of {n(check.rowsRead)} read. {plural(check.shownNow, 'matched product')} will show {check.accepted === 1 ? 'it' : 'them'} at once.{check.charts ? ` ${plural(check.charts, 'size chart')} included.` : ''}</p>
            <List title={`${plural(check.rejected, 'row')} left out`} tone="text-lose" items={check.rejectedRows.map((r) => `Row ${r.row}: ${plain(r.reason, 'a value in this row could not be read.')}`)} />
            <List title={`${plural(check.changed, 'saved value')} will change`} tone="text-warn" items={check.changes.map((c) => `Row ${c.row}, ${c.field.toLowerCase()}: ${value(c.field, c.from)} becomes ${value(c.field, c.to)}`)} />
            <List title={`${plural(check.warnings.length, 'value')} to look at`} items={check.warnings.map((w) => `Row ${w.row}: ${plain(w.message, 'one value looks unusual.')}`)} />
            <List title="How the columns were read" items={[...check.columns.map((c) => `${c.heading}: ${c.readAs}`), ...(check.ignoredColumns.length ? [`Not used: ${check.ignoredColumns.join(', ')}`] : [])]} />
            {check.linksToCheck > 0 && <p className="mt-4 text-[14px] text-soft">{plural(check.linksToCheck, 'link')} to Ajio will be checked like any other match before {check.linksToCheck === 1 ? 'it counts' : 'they count'}.</p>}
            <button type="button" onClick={save} disabled={!check.accepted || busy !== null} className="btn btn-main mt-5 w-full">{busy === 'saving' ? <Busy /> : null}{busy === 'saving' ? 'Saving' : `Save ${plural(check.accepted, 'row')}`}{busy !== 'saving' && <ArrowRight size={18} aria-hidden />}</button>
          </div>
        )}
      </div>
    </Window>
  );
}

export function DataFiles() {
  const me = useMe();
  const canAdd = canDo(me, 'import:run');
  const [files, setFiles] = useState<DataFile[] | null>(null);
  const [conflicts, setConflicts] = useState<DataConflicts | null>(null);
  const [adding, setAdding] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { const [f, c] = await Promise.all([api.dataFiles(), api.dataConflicts()]); setFiles(f.items); setConflicts(c); }
    catch (e) { setError(errorFrom(e, 'The files could not be loaded. Please try again.')); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const remove = async (f: DataFile) => {
    setSure(null); setError(null);
    try { await api.removeDataFile(f.id); setDone(`Took back ${f.filename}. Earlier values show again.`); } catch (e) { setError(errorFrom(e)); }
    load();
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <p className="max-w-[62ch] text-soft">Details that Ajio’s listings leave out can come from the brands, or from a data supplier. Every value keeps its source and date.</p>
        {canAdd && <button type="button" onClick={() => setAdding(true)} className="btn btn-main">Add a file</button>}
      </div>
      {error && <Notice>{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}

      {conflicts && conflicts.total > 0 && (
        <section className="card mb-5 overflow-hidden" aria-labelledby="disagree">
          <div className="border-b border-line px-4 py-4 md:px-6"><h2 id="disagree" className="text-[18px]">{plural(conflicts.total, 'product')} where sources disagree</h2><p className="mt-1 text-[15px] text-soft">The newest value is shown. Check the product page to see which is right.</p></div>
          <ul className="divide-y divide-line">{conflicts.items.map((i) => (
            <li key={i.id} className="px-4 py-4 md:px-6">
              <Link href={`/report/${i.id}`} className="font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">{i.title}</Link>
              {i.conflicts.map((c) => <p key={c.field} className="num mt-1.5 text-[15px] text-soft"><b className="text-ink">{c.label}:</b> {c.values.map((v) => `${value(c.field, v.value)} from ${v.source}${v.at ? `, ${whenIn(v.at)}` : ''}`).join('; ')}</p>)}
            </li>
          ))}</ul>
        </section>
      )}

      {!files && !error && <div className="grid gap-3">{[0, 1].map((i) => <div key={i} className="skeleton h-24 rounded-lg" />)}</div>}
      {files && !files.length && <Empty icon={<FileSpreadsheet size={26} aria-hidden />} title="No files yet" action={canAdd && <a href={api.dataTemplateUrl('brand')} className="btn btn-line"><Download size={18} aria-hidden />Download the brand form</a>}>Send a brand the blank form. Add it here once they have filled it in.</Empty>}
      {files && files.length > 0 && (
        <ul className="card divide-y divide-line">{files.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 md:px-6">
            <div className="min-w-[220px] flex-1">
              <p className="break-words font-semibold">{f.filename}</p>
              <p className="mt-0.5 text-[14px] text-soft">{f.kind === 'brand' ? 'From a brand' : `From ${f.source}`}{f.addedBy ? `, added by ${f.addedBy}` : ''}, {whenIn(f.at)}</p>
              <p className="num mt-0.5 text-[14px] text-mute">{plural(f.accepted, 'row')} saved{f.rejected ? `, ${n(f.rejected)} left out` : ''}{f.charts ? `, ${plural(f.charts, 'size chart')}` : ''}</p>
            </div>
            {canAdd && (sure === f.id
              ? <span className="flex gap-2"><button type="button" onClick={() => remove(f)} className="btn btn-danger">Take back the file</button><button type="button" onClick={() => setSure(null)} className="btn btn-bare">Keep it</button></span>
              : <button type="button" onClick={() => setSure(f.id)} className="btn btn-bare btn-icon" aria-label={`Take back ${f.filename}`}><Trash2 size={18} /></button>)}
          </li>
        ))}</ul>
      )}
      {adding && <AddFile onClose={() => setAdding(false)} onSaved={(t) => { setAdding(false); setDone(t); load(); }} />}
    </div>
  );
}
