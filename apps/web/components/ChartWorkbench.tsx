'use client';
/**
 * Adding one Ajio size chart: open the product page, copy the chart, paste it,
 * check what was read, save. A paste is read the moment it lands, wherever on
 * the screen it lands, and nothing is saved until it is confirmed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ClipboardPaste, ExternalLink, RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import type { ChartPaste, MissingChart, ReadChart } from '@/lib/types';
import { chartFor, errorFrom, plain } from '@/lib/messages';
import { Busy, Notice, Photo, Pick } from './ui';

const ASK = {
  unit: { title: 'Which unit does the chart use?', options: [['inch', 'Inches'], ['cm', 'Centimetres']] },
  basis: { title: 'What does it measure?', options: [['garment', 'The garment'], ['body', 'The body']] },
} as const;
const GENDERS = [['men', 'Men'], ['women', 'Women'], ['boys', 'Boys'], ['girls', 'Girls'], ['kids', 'Kids'], ['unisex', 'Unisex']];

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children?: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[32px_minmax(0,1fr)] gap-x-4">
      <span aria-hidden className={`num grid h-8 w-8 place-items-center rounded-full text-[15px] font-bold ${done ? 'bg-win-bg text-win' : 'bg-act text-on-act'}`}>{done ? <Check size={17} /> : n}</span>
      <div className="min-w-0 pb-7 pt-1">
        <h3 className="text-[17px]">{title}</h3>
        {children && <div className="mt-3">{children}</div>}
      </div>
    </li>
  );
}

function Preview({ read }: { read: ReadChart }) {
  return (
    <div className="scroll-x scroll-hint rounded-lg ring-1 ring-line" tabIndex={0} role="region" aria-label="The chart as it was read">
      <table className="num w-full border-separate border-spacing-0 text-[15px]">
        <thead><tr><th scope="col" className="sticky left-0 bg-surface px-2.5 py-3 md:px-4 text-left font-semibold">Size</th>{read.columns.map((c) => <th key={c} scope="col" className="whitespace-nowrap px-2.5 py-3 md:px-4 text-right font-semibold">{c}</th>)}</tr></thead>
        <tbody>{read.rows.map((r) => (
          <tr key={r.size}><th scope="row" className="sticky left-0 border-t border-line bg-surface px-2.5 py-2.5 md:px-4 text-left font-bold">{r.size}</th>{read.columns.map((c) => <td key={c} className={`whitespace-nowrap border-t border-line px-2.5 py-2.5 md:px-4 text-right ${r.values[c] ? '' : 'text-mute'}`}>{r.values[c] ?? 'None'}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** `target` is a chart from the list; null adds one for any Ajio product by its address. */
export function ChartWorkbench({ target, onSaved }: { target: MissingChart | null; onSaved: (completed: number, conflict: boolean, key: string | null) => void }) {
  const [paste, setPaste] = useState<ChartPaste | null>(null);
  const [typed, setTyped] = useState('');
  const [read, setRead] = useState<ReadChart | null>(null);
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [about, setAbout] = useState({ url: '', brand: '', gender: '', category: '', fit: '' });
  const turn = useRef(0);

  const restart = useCallback(() => { turn.current++; setPaste(null); setTyped(''); setRead(null); setError(null); setBusy(null); }, []);
  useEffect(() => { restart(); setOpened(false); }, [target?.key, restart]);

  const look = useCallback(async (next: ChartPaste) => {
    const mine = ++turn.current;
    setPaste(next); setBusy('reading'); setError(null);
    try { const r = await api.readChart(next); if (mine === turn.current) setRead(r); }
    catch (e) { if (mine === turn.current) { setRead(null); setError(errorFrom(e, 'The chart could not be read. Please try again.')); } }
    finally { if (mine === turn.current) setBusy(null); }
  }, []);

  // A paste counts anywhere on the screen, unless the reader is typing in another field.
  useEffect(() => {
    const on = (e: ClipboardEvent) => {
      const at = e.target as HTMLElement;
      if (at.closest?.('input, textarea:not([data-chart])')) return;
      const text = e.clipboardData?.getData('text/plain') ?? '', html = e.clipboardData?.getData('text/html') ?? '';
      if (!text.trim() && !html.trim()) return;
      e.preventDefault();
      look({ text, html });
    };
    document.addEventListener('paste', on);
    return () => document.removeEventListener('paste', on);
  }, [look]);

  async function fromClipboard() {
    setError(null);
    try {
      const got: ChartPaste = {};
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes('text/html')) got.html = await (await item.getType('text/html')).text();
        if (item.types.includes('text/plain')) got.text = await (await item.getType('text/plain')).text();
      }
      if (got.html || got.text) look(got); else setError('Nothing is copied yet. Copy the chart on the Ajio page first.');
    } catch { setError('Your browser did not share the copied chart. Press and hold in the box above, then choose Paste.'); }
  }

  const url = target?.example.url ?? about.url.trim();
  const ready = Boolean(read?.savable && url && (target || !about.brand || about.category));
  const save = useCallback(async () => {
    if (!paste || !ready || busy) return;
    setBusy('saving'); setError(null);
    try {
      const own = target ? {} : Object.fromEntries(Object.entries(about).filter(([k, v]) => k !== 'url' && v.trim()));
      const r = await api.saveChart({ ...paste, ...own, url, confirmed: true });
      restart(); setAbout({ url: '', brand: '', gender: '', category: '', fit: '' });
      onSaved(r.appliesTo, r.conflict, target?.key ?? null);
    } catch (e) { setError(errorFrom(e, 'The chart was not saved. Please try again.')); setBusy(null); }
  }, [paste, ready, busy, target, about, url, restart, onSaved]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [save]);

  const field = (k: keyof typeof about, label: string, hint?: string) => (
    <label className="block text-[14px] font-semibold">{label}<input value={about[k]} onChange={(e) => setAbout((a) => ({ ...a, [k]: e.target.value }))} placeholder={hint} className="field mt-1.5 font-normal" /></label>
  );
  const errors = (read?.errors ?? []).map((t) => plain(t, 'One part of this chart could not be read.'));
  const asks = (['unit', 'basis'] as const).filter((k) => read?.questions.includes(k) || paste?.[k]);

  return (
    <div>
      {target ? (
        <div className="mb-7 flex items-center gap-4">
          <Photo src={target.example.image} className="h-[104px] w-[84px] flex-none rounded" />
          <div className="min-w-0">
            <h2 className="title-2">{target.brand}</h2>
            <p className="text-soft">{chartFor(target)}</p>
            <p className="mt-1 text-[14px] font-semibold">Completes <span className="num">{target.products}</span> {target.products === 1 ? 'product' : 'products'}</p>
          </div>
        </div>
      ) : (
        <div className="mb-7"><h2 className="title-2">Another Ajio product</h2><p className="mt-1 text-soft">For a chart that is not on the list.</p></div>
      )}

      <ol>
        <Step n={1} title={target ? 'Open the product and copy its size chart' : 'Say which product it is'} done={target ? opened || Boolean(read) : Boolean(url)}>
          {target ? (
            <>
              <a href={target.example.url} target="_blank" rel="noreferrer" onClick={() => setOpened(true)} className={`btn ${read ? 'btn-line' : 'btn-main'}`}>Open on Ajio<ExternalLink size={17} aria-hidden /></a>
              <p className="mt-2.5 text-[14px] text-soft">On the page, open the size chart, select the whole table with its headings, and copy it.</p>
            </>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">{field('url', 'Ajio product address', 'https://www.ajio.com/')}</div>
              {field('brand', 'Brand')}
              <label className="block text-[14px] font-semibold">Gender<Pick value={about.gender} onChange={(e) => setAbout((a) => ({ ...a, gender: e.target.value }))} className="mt-1.5 flex w-full" field="field font-normal"><option value="">Choose</option>{GENDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Pick></label>
              {field('category', 'Category', 'Shirt, jeans, dress')}
              {field('fit', 'Fit, if the page names one', 'Slim')}
            </div>
          )}
        </Step>

        <Step n={2} title={read?.rows.length ? 'Chart read' : 'Paste it here'} done={Boolean(read?.savable)}>
          {!read?.rows.length ? (
            <>
              <textarea data-chart value={typed} rows={4} spellCheck={false} aria-label="Paste the size chart" placeholder="Paste the chart, or type it with one size on each line"
                onChange={(e) => { setTyped(e.target.value); setRead(null); }} onBlur={() => { if (typed.trim()) look({ text: typed }); }}
                className="field !min-h-[132px] !py-3.5 text-[15px]" />
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button type="button" onClick={fromClipboard} className="btn btn-line"><ClipboardPaste size={18} aria-hidden />Paste the copied chart</button>
                {busy === 'reading' && <span role="status" className="flex items-center gap-2 text-[14px] text-soft"><Busy /> Reading the chart</span>}
              </div>
            </>
          ) : (
            <>
              <Preview read={read} />
              <button type="button" onClick={restart} className="btn btn-bare -ml-3 mt-1"><RotateCcw size={16} aria-hidden />Paste a different chart</button>
            </>
          )}
          {errors.length > 0 && <Notice className="mt-3"><ul className="grid gap-1">{errors.map((t) => <li key={t}>{t}</li>)}</ul></Notice>}
          {(read?.warnings.length ?? 0) > 0 && <Notice tone="warn" className="mt-3"><ul className="grid gap-1">{read!.warnings.map((t) => <li key={t}>{plain(t, 'One number looks unusual. Please check it.')}</li>)}</ul></Notice>}
          {asks.map((k) => (
            <fieldset key={k} className="mt-5">
              <legend className="text-[15px] font-semibold">{ASK[k].title}</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {ASK[k].options.map(([v, l]) => <button key={v} type="button" aria-pressed={paste?.[k] === v} onClick={() => look({ ...paste, [k]: v })} className={`btn ${paste?.[k] === v ? 'btn-main' : 'btn-line'}`}>{l}</button>)}
              </div>
            </fieldset>
          ))}
          {error && <Notice className="mt-3">{error}</Notice>}
        </Step>

        <Step n={3} title="Check it against the page, then save">
          <button type="button" onClick={save} disabled={!ready || busy !== null} className="btn btn-main">{busy === 'saving' ? <Busy /> : null}{busy === 'saving' ? 'Saving' : target ? 'Save and go to the next' : 'Save the chart'}{busy !== 'saving' && <ArrowRight size={18} aria-hidden />}</button>
          {ready && <p className="mt-2.5 hidden text-[14px] text-mute lg:block">Or press Ctrl and Enter.</p>}
        </Step>
      </ol>
    </div>
  );
}
