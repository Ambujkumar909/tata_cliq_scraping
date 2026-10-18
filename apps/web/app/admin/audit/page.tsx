'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldX, Search, ChevronDown, ChevronLeft, ChevronRight, Download, Loader2, RefreshCw } from 'lucide-react';
import { admin, type AuditEntry } from '../../../lib/auth';
import { SettingsShell, useMe, canDo, card, btnGhost, when } from '../../../components/auth/chrome';
import { Notice } from '../../../components/auth/kit';

const LABELS: Record<string, string> = {
  'auth.setup': 'Created the workspace owner', 'auth.seed': 'Owner seeded from config', 'auth.login': 'Signed in', 'auth.logout': 'Signed out',
  'auth.mfa': 'Two-step code', 'auth.mfa.enable': 'Turned on two-step', 'auth.mfa.disable': 'Turned off two-step',
  'auth.password.change': 'Changed password', 'auth.password.reset': 'Set password from link', 'auth.session.revoke': 'Signed out a device',
  'auth.session.revoke_all': 'Signed out other devices', 'user.create': 'Invited a user', 'user.update': 'Changed a user',
  'user.reset_link': 'Issued a reset link', 'user.unlock': 'Unlocked an account', 'user.sessions.revoke': 'Signed a user out everywhere',
  'access.denied': 'Was refused access', 'audit.verify': 'Verified the audit log', 'review.decide': 'Decided a review pair',
  'export.run': 'Downloaded data', 'import.run': 'Ran an import', 'catalog.compare': 'Compared a product', 'system.run': 'Ran a system task',
};
const GROUPS = [['', 'All actions'], ['auth.login', 'Sign-ins'], ['auth', 'Account & security'], ['user', 'User management'], ['access.denied', 'Refusals'],
  ['export.run', 'Downloads'], ['review.decide', 'Review decisions'], ['import.run', 'Imports'], ['catalog.compare', 'Comparisons']];

const outcomeTone = { success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', failure: 'bg-rose-500/10 text-rose-700 dark:text-rose-300', denied: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' };
const input = 'h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-ajio focus:ring-4 focus:ring-ajio/15 dark:border-white/15 dark:bg-ink-900 dark:text-white';

function Details({ e }: { e: AuditEntry }) {
  const facts = { ...(e.details || {}), ...(e.ua ? { browser: e.ua } : {}), entry: `#${e.seq}`, at: new Date(e.at).toLocaleString('en-IN') };
  return (
    <dl className="grid gap-x-6 gap-y-1.5 text-xs sm:grid-cols-[160px_1fr]">
      {Object.entries(facts).map(([k, v]) => (
        <Fragment key={k}>
          <dt className="font-medium text-slate-500 dark:text-white/45">{k}</dt>
          <dd className="break-all font-mono text-slate-700 dark:text-white/75">{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export default function AuditPage() {
  const allowed = canDo(useMe(), 'audit:read');
  const [f, setF] = useState({ q: '', action: '', outcome: '', actor: '', since: '', until: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; totalPages: number; items: AuditEntry[] } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [chain, setChain] = useState<{ ok: boolean; entries: number; brokenAt?: number; reason?: string; lastAt?: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const query = useCallback((p: number, pageSize = 50) => admin.audit({
    ...f, since: f.since ? new Date(f.since).toISOString() : '', until: f.until ? new Date(`${f.until}T23:59:59`).toISOString() : '', page: p, pageSize,
  }), [f]);

  useEffect(() => {
    if (!allowed) return undefined;
    const t = setTimeout(() => { query(page).then(setData).catch((e) => setError(e.message)); }, 250);
    return () => clearTimeout(t);
  }, [query, page, allowed]);
  const verify = async () => { setChecking(true); try { setChain(await admin.verifyAudit()); } finally { setChecking(false); } };
  useEffect(() => { if (allowed) verify(); }, [allowed]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setF({ ...f, [k]: e.target.value }); setPage(1); };

  async function csv() {
    setBusy(true);
    try {
      const rows: AuditEntry[] = [];
      for (let p = 1; p <= 50; p++) { const r = await query(p, 200); rows.push(...r.items); if (p >= r.totalPages) break; }
      const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const text = [['seq', 'time', 'actor', 'role', 'action', 'target', 'outcome', 'ip', 'details'].join(','),
        ...rows.map((e) => [e.seq, e.at, e.actor?.email ?? 'system', e.actor?.role ?? '', e.action, e.target ?? '', e.outcome, e.ip ?? '', JSON.stringify(e.details ?? {})].map(cell).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = `pricelens-audit-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    } finally { setBusy(false); }
  }

  return (
    <SettingsShell need="audit:read" title="Audit log" subtitle="Every sign-in, refusal, change and download: who, when, from where, and whether it worked. Entries cannot be edited or removed without breaking the chain."
      actions={<button className={btnGhost} onClick={csv} disabled={busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Download CSV</button>}>
      <div className={`${card} mb-6 flex flex-wrap items-center justify-between gap-4 !p-5 ${chain && !chain.ok ? '!border-rose-300 dark:!border-rose-500/40' : ''}`} role="status">
        <div className="flex items-center gap-3">
          <div className={`grid h-11 w-11 place-items-center rounded-xl ${!chain ? 'bg-slate-500/10 text-slate-400' : chain.ok ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 text-rose-600 dark:text-rose-300'}`}>
            {chain && !chain.ok ? <ShieldX size={22} /> : <ShieldCheck size={22} />}
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {!chain ? 'Checking integrity…' : chain.ok ? 'Integrity verified' : `Tampering detected at entry #${chain.brokenAt}`}
            </div>
            <div className="text-sm text-slate-500 dark:text-white/55">
              {!chain ? ' ' : chain.ok ? `${chain.entries.toLocaleString('en-IN')} entries, each sealed to the one before it.${chain.lastAt ? ` Latest ${when(chain.lastAt)}.` : ''}` : `Entry #${chain.brokenAt} ${chain.reason}. Everything from there on cannot be trusted.`}
            </div>
          </div>
        </div>
        <button className={btnGhost} onClick={verify} disabled={checking}><RefreshCw size={15} className={checking ? 'animate-spin' : ''} /> Verify again</button>
      </div>

      {error && <Notice>{error}</Notice>}
      <div className={`${card} !p-0`}>
        <div className="grid gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06] sm:grid-cols-2 lg:grid-cols-[2fr_1.2fr_1fr_1.4fr_1fr_1fr]">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={f.q} onChange={set('q')} placeholder="Search anything" aria-label="Search the audit log" className={`${input} w-full pl-9`} />
          </div>
          <select value={f.action} onChange={set('action')} aria-label="Action" className={input}>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select value={f.outcome} onChange={set('outcome')} aria-label="Outcome" className={input}>
            <option value="">Any result</option><option value="success">Succeeded</option><option value="failure">Failed</option><option value="denied">Refused</option>
          </select>
          <input value={f.actor} onChange={set('actor')} placeholder="Person's email" aria-label="Person" className={input} />
          <input type="date" value={f.since} onChange={set('since')} aria-label="From date" className={input} />
          <input type="date" value={f.until} onChange={set('until')} aria-label="To date" className={input} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500 dark:text-white/40">
              <tr>{['When', 'Who', 'What', 'Target', 'Result', 'From', ''].map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {!data && [0, 1, 2, 3].map((i) => <tr key={i}><td colSpan={7} className="px-4 py-3"><div className="skeleton h-6 rounded" /></td></tr>)}
              {data?.items.map((e) => (
                <Fragment key={e.seq}>
                  <tr className="cursor-pointer transition hover:bg-slate-50 dark:hover:bg-white/[0.02]" onClick={() => setOpen(open === e.seq ? null : e.seq)}>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-white/65" title={new Date(e.at).toLocaleString('en-IN')}>{when(e.at)}</td>
                    <td className="max-w-[200px] truncate px-4 py-3 text-slate-900 dark:text-white">{e.actor?.email ?? <span className="text-slate-400">{e.action.startsWith('auth.') ? 'Unknown visitor' : 'System'}</span>}</td>
                    <td className="px-4 py-3 text-slate-700 dark:text-white/80">{LABELS[e.action] ?? e.action}</td>
                    <td className="max-w-[220px] truncate px-4 py-3 font-mono text-xs text-slate-500 dark:text-white/50">{e.target ?? '—'}</td>
                    <td className="px-4 py-3"><span className={`chip ${outcomeTone[e.outcome]}`}>{e.outcome === 'success' ? 'OK' : e.outcome === 'failure' ? 'Failed' : 'Refused'}</span></td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-500 dark:text-white/50">{e.ip ?? '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <button aria-label={open === e.seq ? 'Hide details' : 'Show details'} aria-expanded={open === e.seq} onClick={(ev) => { ev.stopPropagation(); setOpen(open === e.seq ? null : e.seq); }}
                        className="rounded-full p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"><ChevronDown size={16} className={`transition ${open === e.seq ? 'rotate-180' : ''}`} /></button>
                    </td>
                  </tr>
                  {open === e.seq && <tr className="bg-slate-50/70 dark:bg-white/[0.02]"><td colSpan={7} className="px-6 py-4"><Details e={e} /></td></tr>}
                </Fragment>
              ))}
              {data && !data.items.length && <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-500 dark:text-white/50">Nothing matches these filters.</td></tr>}
            </tbody>
          </table>
        </div>
        {data && data.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm dark:border-white/[0.06]">
            <span className="text-slate-500 dark:text-white/50">{data.total.toLocaleString('en-IN')} entries · page {page} of {data.totalPages}</span>
            <div className="flex gap-2">
              <button className={btnGhost} disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={16} /></button>
              <button className={btnGhost} disabled={page >= data.totalPages} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={16} /></button>
            </div>
          </div>
        )}
      </div>
    </SettingsShell>
  );
}
