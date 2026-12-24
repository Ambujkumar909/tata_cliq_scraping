'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, Check, Copy, KeyRound, Lock, LogOut, MoreHorizontal, Pencil, Search, ShieldAlert, ShieldCheck, Unlock, UserPlus } from 'lucide-react';
import { admin, setPasswordLink, type Role, type Scope, type User } from '@/lib/auth';
import { errorFrom } from '@/lib/messages';
import { canDo, useMe } from '@/lib/me';
import { Avatar, SettingsShell, useDismiss, when } from '@/components/Shell';
import { Field } from '@/components/auth/kit';
import { Busy, Notice, Window } from '@/components/ui';

type RoleInfo = { value: Role; label: string; rank: number; description: string; permissions: string[] };
type Scopes = { brands: string[]; categories: { value: string; label: string }[] };
type Open = { kind: 'invite' } | { kind: 'edit'; user: User } | { kind: 'link'; link: string; expiresAt: string; name: string; invite?: boolean };

/** Who to look at, one press each. A group nobody is in is not shown. */
const GROUPS: { key: string; label: string; in: (u: User) => boolean }[] = [
  { key: 'all', label: 'Everyone', in: () => true }, { key: 'locked', label: 'Locked', in: (u) => Boolean(u.lockedUntil) },
  { key: 'invited', label: 'Not signed in yet', in: (u) => !u.lastLoginAt && u.status === 'active' },
  { key: 'nomfa', label: 'Two-step off', in: (u) => !u.mfa && u.status === 'active' }, { key: 'disabled', label: 'Disabled', in: (u) => u.status === 'disabled' },
];

const some = (list: string[], all: string) => (list.length ? list.slice(0, 2).join(', ') + (list.length > 2 ? ` and ${list.length - 2} more` : '') : all);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
function sees(s: Scope, scopes: Scopes | null) {
  if (!s) return 'All brands and categories';
  const cats = s.categories.map((c) => scopes?.categories.find((x) => x.value === c)?.label ?? c).map(cap);
  return `${some(s.brands, 'All brands')}; ${some(cats, 'all categories')}`;
}

function CopyLink({ link, expiresAt, name, invite }: { link: string; expiresAt: string; name: string; invite?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { setFailed(true); } };
  return (
    <div className="px-5 pb-7 md:px-7">
      <p className="text-soft">Send this link to {name} privately. It works once, sets their password, and expires on {new Date(expiresAt).toLocaleString('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}.</p>
      <label className="mt-5 block text-[15px] font-semibold">{invite ? 'Invitation link' : 'Password link'}
        <input readOnly value={link} onFocus={(e) => e.target.select()} className="field mt-1.5 text-[14px] font-normal" /></label>
      <button type="button" onClick={copy} className="btn btn-main mt-4 !min-h-[50px] w-full">{copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}<span aria-live="polite">{copied ? 'Copied' : 'Copy the link'}</span></button>
      {failed && <p role="alert" className="mt-3 text-[14px] text-lose">The browser did not allow copying. Select the link above and copy it.</p>}
    </div>
  );
}

function Choice({ name, on, title, children, onPick }: { name: string; on: boolean; title: string; children: string; onPick: () => void }) {
  return (
    <label className={`cursor-pointer rounded-lg p-4 transition-shadow has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus ${on ? 'bg-surface ring-2 ring-inset ring-ink' : 'ring-1 ring-inset ring-line hover:ring-edge'}`}>
      <input type="radio" name={name} className="sr" checked={on} onChange={onPick} />
      <span className="flex items-center gap-2 font-semibold">{title}{on && <Check size={17} aria-hidden />}</span><span className="mt-0.5 block text-[14px] leading-snug text-soft">{children}</span>
    </label>
  );
}

const RolePicker = ({ value, onChange, roles, max }: { value: Role; onChange: (r: Role) => void; roles: RoleInfo[]; max: number }) => (
  <fieldset>
    <legend className="mb-2 text-[15px] font-semibold">What they can do</legend>
    <div className="grid gap-2 md:grid-cols-2">{roles.filter((r) => r.rank <= max).sort((a, b) => a.rank - b.rank).map((r) => <Choice key={r.value} name="role" on={value === r.value} title={r.label} onPick={() => onChange(r.value)}>{r.description}</Choice>)}</div>
  </fieldset>
);

/** Everything, or a chosen set of brands and categories. */
function ScopePicker({ value, onChange, scopes }: { value: Scope; onChange: (s: Scope) => void; scopes: Scopes | null }) {
  const [q, setQ] = useState('');
  const s = value ?? { brands: [], categories: [] };
  const flip = (key: 'brands' | 'categories', v: string) => onChange({ ...s, [key]: s[key].includes(v) ? s[key].filter((x) => x !== v) : [...s[key], v] });
  const pills = (key: 'brands' | 'categories', list: { value: string; label: string }[]) => (
    <div className="flex max-h-[176px] flex-wrap gap-2 overflow-y-auto p-0.5">
      {list.map((o) => { const on = s[key].includes(o.value); return <button key={o.value} type="button" aria-pressed={on} onClick={() => flip(key, o.value)} className={`btn btn-sm ${on ? 'btn-main' : 'btn-line'}`}>{on && <Check size={15} aria-hidden />}{o.label}</button>; })}
      {!list.length && <p className="text-[15px] text-mute">Nothing by that name.</p>}
    </div>
  );
  return (
    <fieldset>
      <legend className="mb-2 text-[15px] font-semibold">What they can see</legend>
      <div className="grid gap-2 md:grid-cols-2">
        <Choice name="scope" on={!value} title="Everything" onPick={() => onChange(null)}>Every brand and category, new ones included.</Choice>
        <Choice name="scope" on={Boolean(value)} title="Selected only" onPick={() => onChange(value ?? { brands: [], categories: [] })}>Only the brands and categories chosen here.</Choice>
      </div>
      {value && (
        <div className="mt-5 grid gap-5">
          <div>
            <p className="mb-2 text-[14px] text-soft"><b className="font-semibold text-ink">Brands:</b> {s.brands.length ? `${s.brands.length} chosen` : 'none chosen, so all are visible'}</p>
            {(scopes?.brands.length ?? 0) > 12 && <label className="field field-row mb-3 !min-h-[44px]"><Search size={17} className="text-mute" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a brand" placeholder="Find a brand" /></label>}
            {pills('brands', (scopes?.brands ?? []).filter((b) => b.toLowerCase().includes(q.trim().toLowerCase())).map((b) => ({ value: b, label: b })))}
          </div>
          <div><p className="mb-2 text-[14px] text-soft"><b className="font-semibold text-ink">Categories:</b> {s.categories.length ? `${s.categories.length} chosen` : 'none chosen, so all are visible'}</p>{pills('categories', (scopes?.categories ?? []).map((c) => ({ ...c, label: cap(c.label) })))}</div>
        </div>
      )}
    </fieldset>
  );
}

/** Inviting someone and changing them ask for the same things. */
function PersonForm({ user, roles, scopes, max, onClose, onDone }: { user?: User; roles: RoleInfo[]; scopes: Scopes | null; max: number; onClose: () => void; onDone: (r: Open | string) => void }) {
  const [f, setF] = useState<{ email: string; name: string; role: Role; scope: Scope }>({ email: user?.email ?? '', name: user?.name ?? '', role: user?.role ?? 'viewer', scope: user?.scope ?? null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (user) { await admin.update(user.id, { name: f.name, role: f.role, scope: f.scope }); onDone(`${f.name || user.name}’s access was updated. It applies from their next action.`); return; }
      const r = await admin.invite(f);
      onDone({ kind: 'link', link: setPasswordLink(r.invite.token, true), expiresAt: r.invite.expiresAt, name: f.name || f.email, invite: true });
    } catch (x) { setError(errorFrom(x)); setBusy(false); }
  }
  return (
    <Window title={user ? `Change ${user.name}` : 'Invite someone'} onClose={onClose} width={720}>
      <form onSubmit={submit} noValidate>
        <div className="grid gap-7 px-5 pb-7 md:px-7">
          {error && <Notice className="">{error}</Notice>}
          <div className="grid gap-x-4 md:grid-cols-2">
            {!user && <Field label="Work email" type="email" autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />}
            <Field label="Name" autoComplete="off" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} roles={roles} max={max} />
          <ScopePicker value={f.scope} onChange={(scope) => setF({ ...f, scope })} scopes={scopes} />
        </div>
        <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-ground px-5 py-4 md:px-7" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
          <button type="button" className="btn btn-bare" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-main" disabled={busy || (!user && !f.email.trim())}>{busy && <Busy />}{user ? 'Save changes' : 'Create the invitation'}</button>
        </div>
      </form>
    </Window>
  );
}

function Actions({ name, items }: { name: string; items: { icon: typeof Ban; label: string; run: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const box = useDismiss(open, () => setOpen(false));
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={`Actions for ${name}`} aria-expanded={open} onClick={() => setOpen(!open)} className="btn btn-bare btn-icon"><MoreHorizontal size={20} /></button>
      {open && (
        <div className="card absolute right-0 top-full z-20 w-[248px] p-1.5 shadow-float">
          {items.map(({ icon: Icon, label, run, danger }) => <button key={label} type="button" onClick={() => { setOpen(false); run(); }} className={`flex min-h-[44px] w-full items-center gap-3 rounded px-3 text-left text-[15px] hover:bg-sunk ${danger ? 'text-lose' : ''}`}><Icon size={18} aria-hidden />{label}</button>)}
        </div>
      )}
    </div>
  );
}

export default function UsersPage() {
  const me = useMe();
  const [users, setUsers] = useState<User[] | null>(null);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [scopes, setScopes] = useState<Scopes | null>(null);
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [group, setGroup] = useState('all');
  const [open, setOpen] = useState<Open | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  const load = useCallback(() => admin.users().then((r) => setUsers(r.items)).catch((e) => setError(errorFrom(e, 'The list of people could not be loaded. Please try again.'))), []);
  // Asked only once the role is known to allow it: no request that can only be refused.
  const allowed = canDo(me, 'users:manage');
  useEffect(() => {
    if (!allowed) return;
    load(); admin.roles().then((r) => setRoles(r.items)).catch(() => {}); admin.scopes().then(setScopes).catch(() => {});
  }, [allowed, load]);
  useEffect(() => { if (!said) return undefined; const t = setTimeout(() => setSaid(null), 6000); return () => clearTimeout(t); }, [said]);

  const rankOf = (r?: Role) => roles.find((x) => x.value === r)?.rank;
  const mine = rankOf(me?.user.role) ?? 0;
  const groups = GROUPS.map((g) => ({ ...g, n: (users ?? []).filter(g.in).length })).filter((g) => g.key === 'all' || g.n > 0);
  const inGroup = groups.find((g) => g.key === group) ?? groups[0];
  const shown = useMemo(() => (users ?? []).filter((u) => inGroup.in(u) && (!role || u.role === role) && `${u.name} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase())), [users, q, role, inGroup]);

  async function act(fn: () => Promise<unknown>, done?: string) {
    setError(null); setSaid(null);
    try { await fn(); if (done) setSaid(done); load(); } catch (e) { setError(errorFrom(e)); }
  }
  const actionsFor = (u: User) => {
    const self = u.id === me?.user.id, active = u.status === 'active';
    return [
      { icon: Unlock, label: 'Unlock account', show: Boolean(u.lockedUntil), run: () => act(() => admin.unlock(u.id), `${u.name} can sign in again.`) },
      { icon: Pencil, label: 'Change role and access', show: !self, run: () => setOpen({ kind: 'edit', user: u }) },
      { icon: KeyRound, label: 'Create a password link', show: true, run: () => act(async () => { const r = await admin.resetLink(u.id); setOpen({ kind: 'link', link: setPasswordLink(r.token), expiresAt: r.expiresAt, name: u.name }); }) },
      { icon: LogOut, label: 'Sign out everywhere', show: !self, run: () => act(() => admin.signOut(u.id), `${u.name} was signed out on every device.`) },
      { icon: active ? Ban : Check, label: active ? 'Disable account' : 'Enable account', danger: active, show: !self,
        run: () => act(() => admin.update(u.id, { status: active ? 'disabled' : 'active' }), active ? `${u.name}’s account is disabled and signed out.` : `${u.name}’s account works again.`) },
    ].filter((i) => i.show);
  };

  return (
    <SettingsShell need="users:manage" title="Users and access" subtitle="Who can use PriceLens, what they may do, and which brands and categories they see."
      actions={<button type="button" className="btn btn-main" onClick={() => setOpen({ kind: 'invite' })}><UserPlus size={18} aria-hidden />Invite someone</button>}>
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Show">
        {groups.map((g) => <button key={g.key} type="button" aria-pressed={g === inGroup} onClick={() => setGroup(g.key)} className={`btn !px-4 ${g === inGroup ? 'btn-main' : 'bg-surface ring-1 ring-inset ring-line hover:ring-edge'}`}>{g.label}<span className="num font-normal opacity-75">{users ? g.n : ''}</span></button>)}
      </div>
      {error && <Notice>{error}</Notice>}
      {said && <Notice tone="success">{said}</Notice>}
      <div className="mb-4 flex flex-wrap gap-2">
        <label className="field field-row !w-auto min-w-[220px] flex-1 !rounded-full !pl-5"><Search size={19} className="flex-none text-mute" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" aria-label="Search people" /></label>
        <select value={role} onChange={(e) => setRole(e.target.value as Role | '')} aria-label="Role" className="field !w-auto !rounded-full !pl-5 font-semibold"><option value="">Every role</option>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
      </div>

      {!users && !error && <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[76px] rounded-lg" />)}</div>}
      {users && (
        <ul className="card divide-y divide-line">
          {shown.map((u) => {
            const can = (rankOf(u.role) ?? 99) <= mine && (u.role !== 'owner' || me?.user.role === 'owner');
            return (
              <li key={u.id} className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-x-3.5 gap-y-2.5 p-4 lg:grid-cols-[44px_minmax(0,1.2fr)_110px_minmax(0,1.2fr)_150px_44px]">
                <Avatar name={u.name} size={44} />
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">{u.name}{u.id === me?.user.id && <span className="font-normal text-mute">(you)</span>}
                    {u.lockedUntil ? <span className="chip tone-lose"><Lock size={13} aria-hidden />Locked</span> : u.status === 'disabled' ? <span className="chip tone-none">Disabled</span> : null}</p>
                  <p className="truncate text-[14px] text-soft">{u.email}</p>
                </div>
                <dl className="contents text-[14px]">
                  <div className="max-lg:order-4 max-lg:col-span-2 max-lg:col-start-2 max-lg:flex max-lg:gap-2"><dt className="text-mute lg:sr-only">Role</dt><dd className="text-[15px] font-semibold">{u.roleLabel}</dd></div>
                  <div className="min-w-0 max-lg:order-5 max-lg:col-span-2 max-lg:col-start-2 max-lg:flex max-lg:gap-2"><dt className="flex-none text-mute lg:sr-only">Sees</dt><dd className="text-soft">{sees(u.scope, scopes)}</dd></div>
                  <div className="max-lg:order-6 max-lg:col-span-2 max-lg:col-start-2 max-lg:flex max-lg:flex-wrap max-lg:gap-x-4"><dt className="sr">Activity</dt>
                    <dd className={u.mfa ? 'flex items-center gap-1.5 text-win' : 'flex items-center gap-1.5 text-soft'}>{u.mfa ? <ShieldCheck size={16} aria-hidden /> : <ShieldAlert size={16} aria-hidden />}Two-step {u.mfa ? 'on' : 'off'}</dd>
                    <dd className="text-mute">{u.lastLoginAt ? `Active ${when(u.lastLoginAt).replace(/^Just/, 'just')}` : 'Not signed in yet'}</dd></div>
                </dl>
                <div className="max-lg:order-2">{can && <Actions name={u.name} items={actionsFor(u)} />}</div>
              </li>
            );
          })}
          {!shown.length && <li className="px-6 py-12 text-center text-soft">Nobody fits that. <button type="button" className="font-semibold text-ink underline underline-offset-4" onClick={() => { setQ(''); setRole(''); setGroup('all'); }}>Show everyone</button></li>}
        </ul>
      )}

      {(open?.kind === 'invite' || open?.kind === 'edit') && (
        <PersonForm key={open.kind} user={open.kind === 'edit' ? open.user : undefined} roles={roles} scopes={scopes} max={mine} onClose={() => setOpen(null)}
          onDone={(r) => { load(); if (typeof r === 'string') { setOpen(null); setSaid(r); } else setOpen(r); }} />
      )}
      {open?.kind === 'link' && <Window title={open.invite ? 'Invitation ready' : 'Password link ready'} onClose={() => setOpen(null)} width={520}><CopyLink {...open} /></Window>}
    </SettingsShell>
  );
}
