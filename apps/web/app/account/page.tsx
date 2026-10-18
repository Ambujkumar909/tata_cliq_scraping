'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { ShieldCheck, ShieldAlert, Monitor, Copy, Download, Check, KeyRound, Eye } from 'lucide-react';
import { auth, AuthError, type Session } from '../../lib/auth';
import { SettingsShell, useMe, Avatar, card, btnPrimary, btnGhost, btnDanger, when, device } from '../../components/auth/chrome';
import { PasswordField, StrengthMeter, passwordChecks, Notice, CodeInput, Field } from '../../components/auth/kit';

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className={`${card} mb-6`}>
      <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">{title}</h2>
      {description && <p className="mt-1 text-sm text-slate-500 dark:text-white/55">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function PasswordForm({ forced, onDone }: { forced: boolean; onDone: () => void }) {
  const me = useMe();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const ready = f.current && passwordChecks(f.next, { email: me?.user.email, name: me?.user.name }).every((c) => c.ok) && f.next === f.again;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const r = await auth.changePassword(f.current, f.next);
      setF({ current: '', next: '', again: '' });
      setMsg({ tone: 'success', text: `Password changed.${r.otherSessionsEnded ? ` Signed out ${r.otherSessionsEnded} other session${r.otherSessionsEnded > 1 ? 's' : ''}.` : ''}` });
      onDone();
    } catch (err) { setMsg({ tone: 'error', text: (err as AuthError).message }); }
    finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="max-w-md">
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <PasswordField label={forced ? 'Current (temporary) password' : 'Current password'} value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" />
      <PasswordField label="New password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" />
      <StrengthMeter password={f.next} email={me?.user.email} name={me?.user.name} />
      <PasswordField label="Type it again" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} autoComplete="new-password"
        error={f.again.length > 0 && f.again !== f.next} hint={f.again && f.again !== f.next ? 'The two passwords do not match.' : undefined} />
      <button type="submit" className={btnPrimary} disabled={!ready || busy}>{busy ? 'Saving…' : 'Change password'}</button>
    </form>
  );
}

function TwoStep() {
  const me = useMe();
  const [on, setOn] = useState<boolean | null>(null);
  const [enrol, setEnrol] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState({ open: false, password: '', code: '' });
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (me) setOn(me.user.mfa); }, [me]);

  const start = async () => { setErr(null); try { setEnrol(await auth.mfaEnroll()); } catch (e) { setErr((e as AuthError).message); } };
  const confirm = async (code: string) => {
    setBusy(true); setErr(null);
    try { const r = await auth.mfaConfirm(code); setCodes(r.recoveryCodes); setEnrol(null); setOn(true); }
    catch (e) { setErr((e as AuthError).message); }
    finally { setBusy(false); }
  };
  const disable = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await auth.mfaDisable(off.password, off.code); setOn(false); setOff({ open: false, password: '', code: '' }); }
    catch (e2) { setErr((e2 as AuthError).message); }
    finally { setBusy(false); }
  };
  const copy = async () => { await navigator.clipboard.writeText(codes!.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`PriceLens recovery codes for ${me?.user.email}\nEach code works once.\n\n${codes!.join('\n')}\n`], { type: 'text/plain' }));
    a.download = 'pricelens-recovery-codes.txt'; a.click();
  };

  if (on === null) return <div className="skeleton h-24 rounded-xl" />;
  if (codes) {
    return (
      <div>
        <Notice tone="success">Two-step verification is on. Save these recovery codes now: they are the way back in if you lose your phone, and they will not be shown again.</Notice>
        <div className="grid max-w-md grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm tracking-wider text-slate-800 dark:border-white/10 dark:bg-white/[0.03] dark:text-white/85">
          {codes.map((c) => <div key={c}>{c}</div>)}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className={btnGhost} onClick={copy}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copied' : 'Copy'}</button>
          <button className={btnGhost} onClick={download}><Download size={16} />Download</button>
          <button className={btnPrimary} onClick={() => setCodes(null)}>I have saved them</button>
        </div>
      </div>
    );
  }
  if (enrol) {
    return (
      <div className="grid gap-8 md:grid-cols-[220px_1fr]">
        <div>
          {/* An <img> of our own SVG: a picture, never markup that could run. */}
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(enrol.qrSvg)}`} alt="QR code to add PriceLens to your authenticator app" className="w-full rounded-xl bg-white p-3 ring-1 ring-slate-200" />
          <button className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-cliq dark:text-cliq-soft" onClick={() => setShowKey((s) => !s)}>
            <KeyRound size={13} /> {showKey ? 'Hide the key' : "Can't scan? Enter a key instead"}
          </button>
          {showKey && <div className="mt-2 break-all rounded-lg bg-slate-100 p-2 font-mono text-xs tracking-wider text-slate-700 dark:bg-white/[0.05] dark:text-white/75">{enrol.secret.replace(/(.{4})/g, '$1 ').trim()}</div>}
        </div>
        <div className="max-w-sm">
          <ol className="mb-5 space-y-2 text-sm text-slate-600 dark:text-white/65">
            <li><span className="font-semibold text-slate-900 dark:text-white">1.</span> Open Google Authenticator, Microsoft Authenticator, Authy or 1Password.</li>
            <li><span className="font-semibold text-slate-900 dark:text-white">2.</span> Scan this code.</li>
            <li><span className="font-semibold text-slate-900 dark:text-white">3.</span> Enter the 6-digit code it shows.</li>
          </ol>
          {err && <Notice>{err}</Notice>}
          <CodeInput onComplete={confirm} disabled={busy} error={Boolean(err)} key={err ?? 'code'} />
          <button className={`${btnGhost} mt-5`} onClick={() => { setEnrol(null); setErr(null); }}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className={`grid h-11 w-11 place-items-center rounded-xl ${on ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-amber-500/10 text-amber-600 dark:text-amber-300'}`}>
            {on ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
          </div>
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">{on ? 'On' : 'Off'}</div>
            <div className="text-sm text-slate-500 dark:text-white/55">{on ? 'Signing in needs your password and a code from your phone.' : 'Anyone with your password can sign in. Turn this on.'}</div>
          </div>
        </div>
        {on ? <button className={btnDanger} onClick={() => setOff({ ...off, open: !off.open })}>Turn off</button> : <button className={btnPrimary} onClick={start}>Turn on</button>}
      </div>
      {err && !off.open && <div className="mt-4"><Notice>{err}</Notice></div>}
      {off.open && (
        <form onSubmit={disable} className="mt-6 max-w-md border-t border-slate-200 pt-6 dark:border-white/10">
          {err && <Notice>{err}</Notice>}
          <PasswordField label="Your password" value={off.password} onChange={(e) => setOff({ ...off, password: e.target.value })} autoComplete="current-password" />
          <Field label="A current code from your app" value={off.code} onChange={(e) => setOff({ ...off, code: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" autoComplete="one-time-code" />
          <button className={btnDanger} disabled={busy || !off.password || off.code.length !== 6}>Turn off two-step verification</button>
        </form>
      )}
    </div>
  );
}

function Sessions() {
  const [items, setItems] = useState<Session[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => auth.sessions().then((r) => setItems(r.items)).catch(() => setItems([]));
  useEffect(() => { load(); }, []);
  const revoke = async (ref: string) => { await auth.revokeSession(ref); load(); };
  const others = async () => { const r = await auth.revokeOtherSessions(); setMsg(`Signed out ${r.ended} other session${r.ended === 1 ? '' : 's'}.`); load(); };
  if (!items) return <div className="skeleton h-24 rounded-xl" />;
  return (
    <div>
      {msg && <Notice tone="success">{msg}</Notice>}
      <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">
        {items.map((s) => (
          <li key={s.ref} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
            <div className="flex items-center gap-3">
              <Monitor size={20} className="text-slate-400 dark:text-white/40" aria-hidden />
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-white">
                  {device(s.ua)} {s.current && <span className="chip ml-1.5 bg-emerald-500/10 !py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">This device</span>}
                </div>
                <div className="text-xs text-slate-500 dark:text-white/50">{s.ip ?? 'Unknown address'} · active {when(s.lastSeenAt)} · {s.remember ? 'remembered 30 days' : 'ends after 2 h idle'}</div>
              </div>
            </div>
            {!s.current && <button className={btnGhost} onClick={() => revoke(s.ref)}>Sign out</button>}
          </li>
        ))}
      </ul>
      {items.length > 1 && <button className={`${btnDanger} mt-4`} onClick={others}>Sign out everywhere else</button>}
    </div>
  );
}

function Account() {
  const me = useMe();
  const router = useRouter();
  const forced = useSearchParams().get('force') === '1' || Boolean(me?.user.mustChangePassword);
  const scope = me?.user.scope;
  return (
    <SettingsShell title="Account & security" subtitle="Your password, two-step verification and where you are signed in.">
      {forced && <Notice>For security, set your own password before continuing. Your current one was temporary.</Notice>}
      <section className={`${card} mb-6 flex flex-wrap items-center gap-5`}>
        {me ? <Avatar name={me.user.name} size={56} /> : <div className="h-14 w-14 rounded-full skeleton" />}
        <div className="min-w-0 flex-1">
          <div className="font-display text-lg font-semibold text-slate-900 dark:text-white">{me?.user.name ?? ' '}</div>
          <div className="text-sm text-slate-500 dark:text-white/55">{me?.user.email}</div>
        </div>
        <div className="text-sm">
          <div className="text-slate-500 dark:text-white/50">Role</div>
          <div className="font-semibold text-slate-900 dark:text-white">{me?.user.roleLabel}</div>
        </div>
        <div className="text-sm">
          <div className="flex items-center gap-1 text-slate-500 dark:text-white/50"><Eye size={13} /> You can see</div>
          <div className="max-w-xs font-semibold text-slate-900 dark:text-white">
            {!scope ? 'All brands and categories' : [scope.brands.length ? scope.brands.join(', ') : 'All brands', scope.categories.length ? scope.categories.join(', ') : 'all categories'].join(' · ')}
          </div>
        </div>
      </section>
      <Section title="Password" description="Changing it signs you out everywhere else.">
        <PasswordForm forced={forced} onDone={() => { if (forced) { router.replace('/'); router.refresh(); } }} />
      </Section>
      <Section title="Two-step verification" description="A code from your phone, on top of your password."><TwoStep /></Section>
      <Section title="Where you are signed in" description="Sign out of anything you do not recognise."><Sessions /></Section>
    </SettingsShell>
  );
}

export default function AccountPage() {
  return <Suspense><Account /></Suspense>;
}
