'use client';
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { UserPlus, Search, ShieldCheck, ShieldOff, Lock, MoreHorizontal, Copy, Check, X, Link2, Unlock, LogOut, Pencil, Ban, RotateCcw, Users as UsersIcon } from 'lucide-react';
import { admin, setPasswordLink, AuthError, type User, type Role, type Scope } from '../../../lib/auth';
import { SettingsShell, useMe, canDo, Avatar, card, btnPrimary, btnGhost, when } from '../../../components/auth/chrome';
import { Field, Notice } from '../../../components/auth/kit';

type RoleInfo = { value: Role; label: string; rank: number; description: string; permissions: string[] };
type Scopes = { brands: string[]; categories: { value: string; label: string }[] };

const roleTone: Record<Role, string> = {
  owner: 'bg-amber-500/10 text-amber-700 dark:text-gold', admin: 'bg-cliq/10 text-cliq dark:text-cliq-soft',
  analyst: 'bg-ajio/10 text-ajio dark:text-ajio-soft', reviewer: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  viewer: 'bg-slate-500/10 text-slate-600 dark:text-white/60',
};

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <motion.div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-sm sm:items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={onClose}>
      <motion.div role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        initial={{ y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-6 shadow-glow dark:border-white/10 dark:bg-ink-900 sm:rounded-3xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-white">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/[0.06] dark:hover:text-white"><X size={18} /></button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}

function CopyLink({ link, expiresAt, invite }: { link: string; expiresAt: string; invite?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <Notice tone="success">
        {invite ? 'Account created. Send this invite link to them' : 'Send this link to them'} privately. It works once and expires {new Date(expiresAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.
      </Notice>
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2 pl-3 dark:border-white/10 dark:bg-white/[0.03]">
        <Link2 size={16} className="shrink-0 text-slate-400" />
        <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link" className="min-w-0 flex-1 bg-transparent font-mono text-xs text-slate-700 outline-none dark:text-white/75" />
        <button className={btnPrimary} onClick={async () => { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
          {copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** "All data" or a chosen set of brands and categories. */
function ScopePicker({ value, onChange, scopes }: { value: Scope; onChange: (s: Scope) => void; scopes: Scopes | null }) {
  const limited = Boolean(value);
  const [q, setQ] = useState('');
  const s = value ?? { brands: [], categories: [] };
  const toggle = (key: 'brands' | 'categories', v: string) => {
    const list = s[key].includes(v) ? s[key].filter((x) => x !== v) : [...s[key], v];
    onChange({ ...s, [key]: list });
  };
  const brands = (scopes?.brands ?? []).filter((b) => b.toLowerCase().includes(q.toLowerCase()));
  return (
    <fieldset className="mb-5">
      <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-white/80">What they can see</legend>
      <div className="grid grid-cols-2 gap-2">
        {[[false, 'All data', 'Every brand and category'], [true, 'Limited', 'Only the brands and categories you pick']].map(([v, t, d]) => (
          <label key={t as string} className={`cursor-pointer rounded-xl border p-3 transition ${limited === v ? 'border-cliq bg-cliq/[0.04] ring-2 ring-cliq/15' : 'border-slate-200 hover:border-slate-300 dark:border-white/10'}`}>
            <input type="radio" className="sr-only" checked={limited === v} onChange={() => onChange(v ? { brands: [], categories: [] } : null)} />
            <div className="text-sm font-semibold text-slate-900 dark:text-white">{t as string}</div>
            <div className="text-xs text-slate-500 dark:text-white/50">{d as string}</div>
          </label>
        ))}
      </div>
      {limited && (
        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-white/50">
              <span>Brands {s.brands.length ? `(${s.brands.length} chosen)` : '(none = all brands)'}</span>
            </div>
            <div className="relative mb-2">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brands" aria-label="Search brands"
                className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none focus:border-ajio focus:ring-4 focus:ring-ajio/15 dark:border-white/15 dark:bg-white/[0.04] dark:text-white" />
            </div>
            <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
              {brands.map((b) => (
                <button type="button" key={b} onClick={() => toggle('brands', b)} aria-pressed={s.brands.includes(b)}
                  className={`chip border transition ${s.brands.includes(b) ? 'border-cliq bg-cliq text-white' : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-white/10 dark:text-white/70'}`}>{b}</button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-500 dark:text-white/50">Categories {s.categories.length ? `(${s.categories.length} chosen)` : '(none = all categories)'}</div>
            <div className="flex flex-wrap gap-1.5">
              {(scopes?.categories ?? []).map((c) => (
                <button type="button" key={c.value} onClick={() => toggle('categories', c.value)} aria-pressed={s.categories.includes(c.value)}
                  className={`chip border transition ${s.categories.includes(c.value) ? 'border-ajio bg-ajio text-white' : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-white/10 dark:text-white/70'}`}>{c.label}</button>
              ))}
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}

function RolePicker({ value, onChange, roles, max }: { value: Role; onChange: (r: Role) => void; roles: RoleInfo[]; max: number }) {
  return (
    <fieldset className="mb-5">
      <legend className="mb-2 text-sm font-medium text-slate-700 dark:text-white/80">Role</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {roles.filter((r) => r.rank <= max).sort((a, b) => b.rank - a.rank).map((r) => (
          <label key={r.value} className={`cursor-pointer rounded-xl border p-3 transition ${value === r.value ? 'border-cliq bg-cliq/[0.04] ring-2 ring-cliq/15' : 'border-slate-200 hover:border-slate-300 dark:border-white/10'}`}>
            <input type="radio" name="role" className="sr-only" checked={value === r.value} onChange={() => onChange(r.value)} />
            <div className="text-sm font-semibold text-slate-900 dark:text-white">{r.label}</div>
            <div className="text-xs leading-snug text-slate-500 dark:text-white/50">{r.description}</div>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const describeScope = (s: Scope) => !s ? 'All data' : [s.brands.length ? s.brands.slice(0, 2).join(', ') + (s.brands.length > 2 ? ` +${s.brands.length - 2}` : '') : 'All brands', s.categories.length ? `${s.categories.length} categor${s.categories.length > 1 ? 'ies' : 'y'}` : ''].filter(Boolean).join(' · ');

export default function UsersPage() {
  const me = useMe();
  const [users, setUsers] = useState<User[] | null>(null);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [scopes, setScopes] = useState<Scopes | null>(null);
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState<Role | ''>('');
  const [modal, setModal] = useState<null | { kind: 'invite' } | { kind: 'edit'; user: User } | { kind: 'link'; link: string; expiresAt: string; invite?: boolean }>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const load = () => admin.users().then((r) => setUsers(r.items)).catch((e) => setError(e.message));
  // Asked only once the role is known to allow it: no request that can only be refused.
  const allowed = canDo(me, 'users:manage');
  useEffect(() => {
    if (!allowed) return;
    load(); admin.roles().then((r) => setRoles(r.items)).catch(() => {}); admin.scopes().then(setScopes).catch(() => {});
  }, [allowed]);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 3500); return () => clearTimeout(t); }, [flash]);

  const myRank = roles.find((r) => r.value === me?.user.role)?.rank ?? 0;
  const shown = useMemo(() => (users ?? []).filter((u) => (!roleFilter || u.role === roleFilter) && `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase())), [users, q, roleFilter]);
  const stats = users && { total: users.length, active: users.filter((u) => u.status === 'active').length, mfa: users.filter((u) => u.mfa).length, locked: users.filter((u) => u.lockedUntil).length };

  async function act(fn: () => Promise<unknown>, ok: string) {
    setMenu(null); setError(null);
    try { await fn(); setFlash(ok); load(); } catch (e) { setError((e as AuthError).message); }
  }

  return (
    <SettingsShell need="users:manage" title="Users & access" subtitle="Invite people, decide what each role may do and which brands and categories each person can see. Every change is in the audit log."
      actions={<button className={btnPrimary} onClick={() => setModal({ kind: 'invite' })}><UserPlus size={16} /> Invite user</button>}>
      {stats && (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['People', stats.total, UsersIcon], ['Active', stats.active, Check], ['Using 2-step', `${stats.mfa}/${stats.total}`, ShieldCheck], ['Locked now', stats.locked, Lock]].map(([label, v, I]) => {
            const Icon = I as typeof Check;
            return (
              <div key={label as string} className={`${card} !p-4`}>
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-white/50"><Icon size={14} />{label as string}</div>
                <div className="mt-1 font-display text-2xl font-bold text-slate-900 dark:text-white">{v as number}</div>
              </div>
            );
          })}
        </div>
      )}
      {error && <Notice>{error}</Notice>}
      <AnimatePresence>{flash && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}><Notice tone="success">{flash}</Notice></motion.div>}</AnimatePresence>

      <div className={`${card} !p-0`}>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06]">
          <div className="relative min-w-[220px] flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or email" aria-label="Search users"
              className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm outline-none focus:border-ajio focus:ring-4 focus:ring-ajio/15 dark:border-white/15 dark:bg-white/[0.04] dark:text-white" />
          </div>
          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as Role | '')} aria-label="Filter by role"
            className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-ajio dark:border-white/15 dark:bg-ink-900 dark:text-white">
            <option value="">All roles</option>
            {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500 dark:text-white/40">
              <tr>{['Person', 'Role', 'Can see', '2-step', 'Last active', 'Status', ''].map((h) => <th key={h} scope="col" className="px-4 py-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/[0.06]">
              {!users && [0, 1, 2].map((i) => <tr key={i}><td colSpan={7} className="px-4 py-4"><div className="skeleton h-8 rounded-lg" /></td></tr>)}
              {shown.map((u) => {
                const manageable = (roles.find((r) => r.value === u.role)?.rank ?? 99) <= myRank && (u.role !== 'owner' || me?.user.role === 'owner');
                const self = u.id === me?.user.id;
                return (
                  <tr key={u.id} className={u.status === 'disabled' ? 'opacity-55' : ''}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.name} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-900 dark:text-white">{u.name} {self && <span className="text-xs font-normal text-slate-400">(you)</span>}</div>
                          <div className="truncate text-xs text-slate-500 dark:text-white/50">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3"><span className={`chip ${roleTone[u.role]}`}>{u.roleLabel}</span></td>
                    <td className="max-w-[200px] truncate px-4 py-3 text-slate-600 dark:text-white/65" title={describeScope(u.scope)}>{describeScope(u.scope)}</td>
                    <td className="px-4 py-3">{u.mfa ? <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><ShieldCheck size={15} /> On</span> : <span className="inline-flex items-center gap-1 text-slate-400"><ShieldOff size={15} /> Off</span>}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600 dark:text-white/65">{u.lastLoginAt ? when(u.lastLoginAt) : <span className="text-amber-600 dark:text-amber-300">Invited</span>}</td>
                    <td className="px-4 py-3">
                      {u.lockedUntil ? <span className="chip bg-rose-500/10 text-rose-700 dark:text-rose-300"><Lock size={12} /> Locked</span>
                        : u.status === 'disabled' ? <span className="chip bg-slate-500/10 text-slate-600 dark:text-white/60">Disabled</span>
                        : <span className="chip bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Active</span>}
                    </td>
                    <td className="relative px-4 py-3 text-right">
                      {manageable && (
                        <>
                          <button aria-label={`Actions for ${u.name}`} aria-haspopup="menu" aria-expanded={menu === u.id} onClick={() => setMenu(menu === u.id ? null : u.id)}
                            className="grid h-9 w-9 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 dark:text-white/50 dark:hover:bg-white/[0.06]"><MoreHorizontal size={18} /></button>
                          {menu === u.id && (
                            <div role="menu" className="absolute right-4 z-20 mt-1 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 text-left shadow-glow dark:border-white/10 dark:bg-ink-900">
                              {[
                                { icon: Pencil, label: 'Edit role & access', run: () => { setMenu(null); setModal({ kind: 'edit', user: u }); }, show: !self },
                                { icon: RotateCcw, label: 'Send password reset link', run: () => act(async () => { const r = await admin.resetLink(u.id); setModal({ kind: 'link', link: setPasswordLink(r.token), expiresAt: r.expiresAt }); }, 'Reset link created.'), show: true },
                                { icon: Unlock, label: 'Unlock account', run: () => act(() => admin.unlock(u.id), `${u.name} can sign in again.`), show: Boolean(u.lockedUntil) },
                                { icon: LogOut, label: 'Sign out everywhere', run: () => act(() => admin.signOut(u.id), `${u.name} was signed out everywhere.`), show: !self },
                                { icon: u.status === 'active' ? Ban : Check, label: u.status === 'active' ? 'Disable account' : 'Enable account', danger: u.status === 'active',
                                  run: () => act(() => admin.update(u.id, { status: u.status === 'active' ? 'disabled' : 'active' }), u.status === 'active' ? `${u.name} is disabled and signed out.` : `${u.name} is active again.`), show: !self },
                              ].filter((i) => i.show).map(({ icon: I, label, run, danger }) => (
                                <button key={label} role="menuitem" onClick={run} className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition hover:bg-slate-100 dark:hover:bg-white/[0.06] ${danger ? 'text-rose-600 dark:text-rose-300' : 'text-slate-700 dark:text-white/80'}`}>
                                  <I size={15} />{label}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {users && !shown.length && <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-500 dark:text-white/50">No one matches that search.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <AnimatePresence>
        {modal?.kind === 'invite' && <InviteModal roles={roles} scopes={scopes} max={myRank} onClose={() => setModal(null)}
          onDone={(link, expiresAt) => { load(); setModal({ kind: 'link', link, expiresAt, invite: true }); }} />}
        {modal?.kind === 'edit' && <EditModal user={modal.user} roles={roles} scopes={scopes} max={myRank} onClose={() => setModal(null)}
          onDone={(msg) => { load(); setModal(null); setFlash(msg); }} />}
        {modal?.kind === 'link' && <Modal title={modal.invite ? 'Invite ready' : 'Reset link ready'} onClose={() => setModal(null)}><CopyLink link={modal.link} expiresAt={modal.expiresAt} invite={modal.invite} /></Modal>}
      </AnimatePresence>
    </SettingsShell>
  );
}

function InviteModal({ roles, scopes, max, onClose, onDone }: { roles: RoleInfo[]; scopes: Scopes | null; max: number; onClose: () => void; onDone: (link: string, expiresAt: string) => void }) {
  const [f, setF] = useState<{ email: string; name: string; role: Role; scope: Scope }>({ email: '', name: '', role: 'viewer', scope: null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await admin.invite(f); onDone(setPasswordLink(r.invite.token, true), r.invite.expiresAt); }
    catch (e2) { setErr((e2 as AuthError).message); setBusy(false); }
  }
  return (
    <Modal title="Invite someone" onClose={onClose} wide>
      {err && <Notice>{err}</Notice>}
      <form onSubmit={submit} noValidate>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label="Work email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoFocus required />
          <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </div>
        <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} roles={roles} max={max} />
        <ScopePicker value={f.scope} onChange={(scope) => setF({ ...f, scope })} scopes={scopes} />
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-5 dark:border-white/[0.06]">
          <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
          <button type="submit" className={btnPrimary} disabled={busy || !f.email}>{busy ? 'Creating…' : 'Create invite'}</button>
        </div>
      </form>
    </Modal>
  );
}

function EditModal({ user, roles, scopes, max, onClose, onDone }: { user: User; roles: RoleInfo[]; scopes: Scopes | null; max: number; onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState<{ name: string; role: Role; scope: Scope }>({ name: user.name, role: user.role, scope: user.scope });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await admin.update(user.id, f); onDone(`${f.name}'s role and access were updated. Less access takes effect immediately.`); }
    catch (e2) { setErr((e2 as AuthError).message); setBusy(false); }
  }
  return (
    <Modal title={`Edit ${user.name}`} onClose={onClose} wide>
      {err && <Notice>{err}</Notice>}
      <form onSubmit={submit}>
        <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} roles={roles} max={max} />
        <ScopePicker value={f.scope} onChange={(scope) => setF({ ...f, scope })} scopes={scopes} />
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-5 dark:border-white/[0.06]">
          <button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
          <button type="submit" className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}

