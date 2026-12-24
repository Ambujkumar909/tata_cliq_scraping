'use client';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Download, RefreshCw, Search, ShieldCheck, ShieldX, SlidersHorizontal } from 'lucide-react';
import { admin, type AuditEntry } from '@/lib/auth';
import { actionLabel, detailLabel, errorFrom } from '@/lib/messages';
import { canDo, useMe } from '@/lib/me';
import { device, SettingsShell, when, whenIn } from '@/components/Shell';
import { Busy, Notice } from '@/components/ui';

type Chain = { ok: boolean; entries: number; brokenAt?: number; lastAt?: string };
const NONE = { q: '', action: '', outcome: '', actor: '', since: '', until: '' };
/** The questions a log is opened with, one press each. */
const VIEWS: [string, Partial<typeof NONE>][] = [
  ['Everything', {}], ['Failed sign-ins', { action: 'auth.login', outcome: 'failure' }], ['Refused', { outcome: 'denied' }], ['User changes', { action: 'user' }],
  ['Downloads', { action: 'export.run' }], ['Review decisions', { action: 'review.decide' }], ['Imports', { action: 'import.run' }],
];
const RESULT = { success: ['Done', 'text-soft'], failure: ['Failed', 'text-lose'], denied: ['Refused', 'text-warn'] } as const;
const n = (x: number) => x.toLocaleString('en-IN');
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
const who = (e: AuditEntry) => e.actor?.email ?? (e.action.startsWith('auth.') ? 'Unknown visitor' : 'PriceLens');
const stamp = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });
const plain = (v: unknown): string => (v == null ? 'None' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? stamp(v) : Array.isArray(v) ? v.map(plain).join(', ') || 'None'
  : typeof v === 'object' ? Object.entries(v as object).map(([k, x]) => `${detailLabel(k)}: ${plain(x)}`).join('; ') || 'None' : String(v));

function Entry({ e }: { e: AuditEntry }) {
  const [text, tone] = RESULT[e.outcome];
  const facts: [string, string][] = [
    ...(e.target ? [['On', e.target] as [string, string]] : []), ...Object.entries(e.details ?? {}).map(([k, v]) => [detailLabel(k), plain(v)] as [string, string]),
    ...(e.ip ? [['Address', e.ip] as [string, string]] : []), ...(e.ua ? [['Device', device(e.ua)] as [string, string]] : []),
    ['Time', stamp(e.at)], ['Entry', n(e.seq)],
  ];
  return (
    <li>
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_20px] items-center gap-x-4 gap-y-0.5 px-4 py-3 hover:bg-sunk md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_90px_120px_20px] md:px-5">
          <span className="truncate text-[15px] font-semibold">{actionLabel(e.action)}</span>
          <span className="truncate text-[14px] text-soft max-md:order-4 max-md:col-span-2">{who(e)}</span>
          <span className={`text-[14px] font-semibold ${tone}`}>{text}</span>
          <span className="num text-[14px] text-mute max-md:order-5 max-md:col-start-1">{when(e.at)}</span>
          <ChevronDown size={17} className="text-mute transition-transform group-open:rotate-180 max-md:order-3" aria-hidden />
        </summary>
        <dl className="grid gap-x-6 gap-y-2 bg-sunk px-4 py-4 text-[14px] md:grid-cols-[170px_minmax(0,1fr)] md:px-5">
          {facts.map(([k, v], i) => <div key={`${k}${i}`} className="contents max-md:block"><dt className="text-mute">{k}</dt><dd className="num break-words">{v}</dd></div>)}
        </dl>
      </details>
    </li>
  );
}

export default function AuditPage() {
  const allowed = canDo(useMe(), 'audit:read');
  const [f, setF] = useState(NONE);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; totalPages: number; items: AuditEntry[] } | null>(null);
  const [chain, setChain] = useState<Chain | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const extra = [f.actor, f.since, f.until].filter(Boolean).length;

  const query = useCallback((p: number, pageSize = 50) => admin.audit({
    ...f, since: f.since ? new Date(`${f.since}T00:00:00`).toISOString() : '', until: f.until ? new Date(`${f.until}T23:59:59`).toISOString() : '', page: p, pageSize,
  }), [f]);
  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    const t = setTimeout(() => query(page).then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => { if (live) setError(errorFrom(e, 'The audit log could not be loaded. Please try again.')); }), 220);
    return () => { live = false; clearTimeout(t); };
  }, [query, page, allowed]);
  const verify = useCallback(async () => {
    setChecking(true);
    try { setChain(await admin.verifyAudit()); } catch (e) { setError(errorFrom(e, 'The log could not be checked. Please try again.')); } finally { setChecking(false); }
  }, []);
  useEffect(() => { if (allowed) verify(); }, [allowed, verify]);
  const set = (part: Partial<typeof NONE>) => { setF((x) => ({ ...x, ...part })); setPage(1); };

  async function csv() {
    setBusy(true); setError(null);
    try {
      const rows: AuditEntry[] = [];
      for (let p = 1; p <= 50; p++) { const r = await query(p, 200); rows.push(...r.items); if (p >= r.totalPages) break; }
      // A cell that starts like a formula is kept as text, so opening the file runs nothing.
      const cell = (v: unknown) => `"${String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      const text = [['Entry', 'Time', 'Person', 'Role', 'Action', 'On', 'Result', 'Address', 'Details'],
        ...rows.map((e) => [e.seq, e.at, who(e), e.actor?.role ?? '', actionLabel(e.action), e.target ?? '', RESULT[e.outcome][0], e.ip ?? '', Object.entries(e.details ?? {}).map(([k, v]) => `${detailLabel(k)}: ${plain(v)}`).join('; ')])].map((r) => r.map(cell).join(',')).join('\n');
      const a = document.createElement('a'), href = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: 'text/csv;charset=utf-8' }));
      a.href = href; a.download = `PriceLens audit log ${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (e) { setError(errorFrom(e, 'The file could not be made. Please try again.')); } finally { setBusy(false); }
  }

  return (
    <SettingsShell need="audit:read" title="Audit log" subtitle="Every sign-in, refusal, change and download: who, when, from where, and how it ended."
      actions={<button type="button" className="btn btn-line" onClick={csv} disabled={busy || !data?.total}>{busy ? <Busy /> : <Download size={18} aria-hidden />}Download</button>}>
      <div className={`mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg p-4 md:px-5 ${chain && !chain.ok ? 'tone-lose' : 'bg-surface ring-1 ring-line'}`} role="status">
        <span className={!chain ? 'text-mute' : chain.ok ? 'text-win' : ''}>{chain && !chain.ok ? <ShieldX size={26} aria-hidden /> : <ShieldCheck size={26} aria-hidden />}</span>
        <div className="min-w-0 flex-1 md:basis-[240px]">
          <p className="font-semibold">{!chain ? 'Checking the log' : chain.ok ? 'The log is complete and unaltered' : `The log was altered at entry ${n(chain.brokenAt ?? 0)}`}</p>
          <p className="num text-[14px] text-soft">{!chain ? 'Each entry is compared with the one before it.' : chain.ok ? `${n(chain.entries)} entries checked${chain.lastAt ? `, the latest ${whenIn(chain.lastAt)}` : ''}.` : 'Entries from there on cannot be relied on. Tell the workspace owner.'}</p>
        </div>
        <button type="button" className="btn btn-bare max-md:!w-11 max-md:!px-0" onClick={verify} disabled={checking}><RefreshCw size={16} className={checking ? 'spin' : ''} aria-hidden /><span className="max-md:sr-only">Check again</span></button>
      </div>

      {error && <Notice>{error}</Notice>}
      <div className="scroll-x -mx-4 mb-4 flex gap-2 px-4 py-0.5 md:mx-0 md:flex-wrap md:px-0.5" role="group" aria-label="Views">
        {VIEWS.map(([label, part]) => { const on = same(f, { ...NONE, ...part }); return <button key={label} type="button" aria-pressed={on} onClick={() => { setF({ ...NONE, ...part }); setPage(1); }} className={`btn flex-none !px-4 ${on ? 'btn-main' : 'bg-surface ring-1 ring-inset ring-line hover:ring-edge'}`}>{label}</button>; })}
      </div>
      <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_170px_170px]">
        <label className="field field-row"><Search size={18} className="flex-none text-mute" aria-hidden /><input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Product or file" aria-label="Search the log: product, file or address" /></label>
        <button type="button" onClick={() => setMore(!more)} aria-expanded={more} aria-controls="log-filters" className="btn btn-line md:hidden"><SlidersHorizontal size={18} aria-hidden />Filters{extra > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-act px-1.5 text-[12px] font-bold text-on-act">{extra}<span className="sr"> applied</span></span>}</button>
        <div id="log-filters" className={`grid gap-2 max-md:col-span-2 md:contents ${more ? '' : 'max-md:hidden'}`}>
          <input value={f.actor} onChange={(e) => set({ actor: e.target.value })} placeholder="Person’s email" aria-label="Person’s email" className="field" />
          <label className="field field-row !gap-2"><span className="text-[14px] text-mute">From</span><input type="date" value={f.since} max={f.until || undefined} onChange={(e) => set({ since: e.target.value })} /></label>
          <label className="field field-row !gap-2"><span className="text-[14px] text-mute">To</span><input type="date" value={f.until} min={f.since || undefined} onChange={(e) => set({ until: e.target.value })} /></label>
        </div>
      </div>
      <p className="num mb-3 flex min-h-[36px] items-center gap-3 text-[15px] text-soft" role="status">{data ? `${n(data.total)} ${data.total === 1 ? 'entry' : 'entries'}` : ''}{!same(f, NONE) && <button type="button" className="btn btn-sm btn-bare" onClick={() => { setF(NONE); setPage(1); }}>Clear all</button>}</p>

      {!data && !error && <div className="grid gap-2">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-12 rounded" />)}</div>}
      {data && (data.items.length
        ? <ul className="card divide-y divide-line overflow-hidden">{data.items.map((e) => <Entry key={e.seq} e={e} />)}</ul>
        : <p className="card px-6 py-12 text-center text-soft">No entry fits that. Clear a filter to see more.</p>)}
      {data && data.totalPages > 1 && (
        <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-4">
          <button type="button" className="btn btn-line btn-icon" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={19} /></button>
          <span className="num text-[15px] text-soft">Page {n(page)} of {n(data.totalPages)}</span>
          <button type="button" className="btn btn-line btn-icon" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={19} /></button>
        </nav>
      )}
    </SettingsShell>
  );
}
