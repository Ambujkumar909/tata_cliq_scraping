'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Check, Copy, Download, Monitor, ShieldAlert, ShieldCheck, Smartphone } from 'lucide-react';
import { auth, type Session } from '@/lib/auth';
import { forgetMe, useMe } from '@/lib/me';
import { categoryLabel, errorFrom } from '@/lib/messages';
import { Avatar, SettingsShell, device, whenIn } from '@/components/Shell';
import { CodeInput, Field, PasswordField, PasswordRules, TextButton, passwordChecks } from '@/components/auth/kit';
import { Busy, Notice } from '@/components/ui';

function Section({ title, about, children }: { title: string; about: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-5 border-t border-line py-8 lg:grid-cols-[270px_minmax(0,1fr)] lg:py-10">
      <div><h2 className="title-2">{title}</h2><p className="mt-1.5 text-soft">{about}</p></div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function PasswordForm({ forced, onDone }: { forced: boolean; onDone: () => void }) {
  const me = useMe();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const who = { email: me?.user.email, name: me?.user.name };
  const mismatch = f.again.length > 0 && f.again !== f.next;
  const ready = f.current && passwordChecks(f.next, who).every((c) => c.ok) && f.next === f.again;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setSaid(null);
    try {
      const r = await auth.changePassword(f.current, f.next);
      setF({ current: '', next: '', again: '' });
      setSaid({ tone: 'success', text: `Your password is changed.${r.otherSessionsEnded ? ` ${r.otherSessionsEnded} other ${r.otherSessionsEnded > 1 ? 'devices were' : 'device was'} signed out.` : ''}` });
      onDone();
    } catch (err) { setSaid({ tone: 'error', text: errorFrom(err) }); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} noValidate className="max-w-[430px]">
      {said && <Notice tone={said.tone}>{said.text}</Notice>}
      <PasswordField label={forced ? 'Temporary password' : 'Current password'} value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" />
      <PasswordField label="New password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" />
      <PasswordRules password={f.next} {...who} />
      <PasswordField label="Type it again" value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} autoComplete="new-password" error={mismatch} hint={mismatch ? 'The two passwords do not match.' : undefined} />
      <button type="submit" className="btn btn-main" disabled={!ready || busy}>{busy && <Busy />}Change password</button>
    </form>
  );
}

function TwoStep() {
  const me = useMe();
  const [on, setOn] = useState<boolean | null>(null);
  const [enrol, setEnrol] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState({ open: false, password: '', code: '' });
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (me) setOn(me.user.mfa); }, [me]);

  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(errorFrom(e)); setTries((n) => n + 1); } finally { setBusy(false); } };
  const start = () => run(async () => setEnrol(await auth.mfaEnroll()));
  const confirm = (code: string) => run(async () => { const r = await auth.mfaConfirm(code); setCodes(r.recoveryCodes); setEnrol(null); setOn(true); forgetMe(); });
  const disable = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await auth.mfaDisable(off.password, off.code); setOn(false); setOff({ open: false, password: '', code: '' }); forgetMe(); }); };
  const copy = async () => { try { await navigator.clipboard.writeText(codes!.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setError('The codes could not be copied. Download them instead.'); } };
  const download = () => {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([`PriceLens recovery codes for ${me?.user.email}\nEach code works once.\n\n${codes!.join('\n')}\n`], { type: 'text/plain' }));
    a.href = url; a.download = 'pricelens-recovery-codes.txt'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (on === null) return <div className="skeleton h-24 rounded-lg" />;
  if (codes) {
    return (
      <div className="max-w-[520px]">
        <Notice tone="success">Two-step verification is on. Save these recovery codes now. They let you in if you lose your phone, and they are shown only once.</Notice>
        {error && <Notice>{error}</Notice>}
        <ul className="num grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg bg-sunk p-5 text-[17px] font-semibold tracking-[.08em]">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn btn-line" onClick={copy}>{copied ? <Check size={17} aria-hidden /> : <Copy size={17} aria-hidden />}{copied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="btn btn-line" onClick={download}><Download size={17} aria-hidden />Download</button>
          <button type="button" className="btn btn-main" onClick={() => setCodes(null)}>I have saved them</button>
        </div>
      </div>
    );
  }
  if (enrol) {
    return (
      <div className="grid gap-8 md:grid-cols-[212px_minmax(0,1fr)]">
        <div>
          {/* Shown as a picture: markup from the answer is never put in the page. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(enrol.qrSvg)}`} alt="QR code that adds PriceLens to your authenticator app" className="w-[212px] rounded-lg bg-white p-3 ring-1 ring-line" />
          <div className="mt-2"><TextButton onClick={() => setShowKey((s) => !s)}>{showKey ? 'Hide the key' : 'Type a key instead'}</TextButton></div>
          {showKey && <p className="num mt-2 break-all rounded bg-sunk p-3 text-[14px] tracking-[.08em]">{enrol.secret.replace(/(.{4})/g, '$1 ').trim()}</p>}
        </div>
        <div className="max-w-[400px]">
          <ol className="mb-5 grid list-decimal gap-2 pl-5"><li>Open the authenticator app on your phone.</li><li>Scan this code with it.</li><li>Enter the 6 digits it shows.</li></ol>
          {error && <Notice>{error}</Notice>}
          <CodeInput key={tries} onComplete={confirm} disabled={busy} error={Boolean(error)} />
          <button type="button" className="btn btn-bare -ml-3 mt-4" onClick={() => { setEnrol(null); setError(null); }}>Cancel</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="flex items-start gap-3">{on ? <ShieldCheck size={24} className="mt-0.5 flex-none text-win" aria-hidden /> : <ShieldAlert size={24} className="mt-0.5 flex-none text-warn" aria-hidden />}<span><b>{on ? 'On' : 'Off'}</b><span className="block text-soft">{on ? 'Signing in takes your password and a code from your phone.' : 'Anyone who has your password can sign in.'}</span></span></p>
        {on ? <button type="button" className="btn btn-danger" aria-expanded={off.open} onClick={() => setOff({ ...off, open: !off.open })}>Turn off</button> : <button type="button" className="btn btn-main" disabled={busy} onClick={start}>Turn on</button>}
      </div>
      {error && !off.open && <Notice className="mt-4">{error}</Notice>}
      {off.open && (
        <form onSubmit={disable} className="mt-6 max-w-[430px]">
          {error && <Notice>{error}</Notice>}
          <PasswordField label="Your password" value={off.password} onChange={(e) => setOff({ ...off, password: e.target.value })} autoComplete="current-password" />
          <Field label="Current code from your app" value={off.code} onChange={(e) => setOff({ ...off, code: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" autoComplete="one-time-code" className="num" />
          <button type="submit" className="btn btn-danger" disabled={busy || !off.password || off.code.length !== 6}>Turn off two-step verification</button>
        </form>
      )}
    </div>
  );
}

function Devices() {
  const [items, setItems] = useState<Session[] | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => auth.sessions().then((r) => setItems(r.items)).catch((e) => { setItems([]); setError(errorFrom(e)); }), []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<string>) => { setError(null); setSaid(null); try { setSaid(await fn()); } catch (e) { setError(errorFrom(e)); } load(); };
  if (!items) return <div className="skeleton h-28 rounded-lg" />;
  return (
    <div>
      {said && <Notice tone="success">{said}</Notice>}
      {error && <Notice>{error}</Notice>}
      <ul className="divide-y divide-line">
        {items.map((s) => {
          const Icon = /iPhone|Android|Mobile/.test(s.ua ?? '') ? Smartphone : Monitor;
          return (
            <li key={s.ref} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-4 first:pt-0">
              <div className="flex min-w-0 items-start gap-3"><Icon size={22} className="mt-0.5 flex-none text-mute" aria-hidden />
                <div className="min-w-0"><p className="flex flex-wrap items-center gap-2 font-semibold">{device(s.ua)}{s.current && <span className="chip tone-win">This device</span>}</p>
                  <p className="text-[14px] text-soft">Active {whenIn(s.lastSeenAt)}{s.ip ? ` from ${s.ip}` : ''}. {s.remember ? 'Stays signed in for 30 days.' : 'Signs out after 2 hours without use.'}</p></div></div>
              {!s.current && <button type="button" className="btn btn-line btn-sm" onClick={() => act(async () => { await auth.revokeSession(s.ref); return `${device(s.ua)} is signed out.`; })}>Sign out</button>}
            </li>
          );
        })}
      </ul>
      {items.length > 1 && <button type="button" className="btn btn-danger mt-3" onClick={() => act(async () => { const r = await auth.revokeOtherSessions(); return `${r.ended} other ${r.ended === 1 ? 'device is' : 'devices are'} signed out.`; })}>Sign out everywhere else</button>}
    </div>
  );
}

function Account() {
  const me = useMe();
  const router = useRouter();
  const forced = useSearchParams().get('force') === '1' || Boolean(me?.user.mustChangePassword);
  const scope = me?.user.scope;
  const sees = !scope ? 'All brands and categories' : `${scope.brands.length ? scope.brands.join(', ') : 'All brands'}; ${scope.categories.length ? scope.categories.map((c) => categoryLabel(c)).join(', ').toLowerCase() : 'all categories'}`;
  return (
    <SettingsShell title="Account and security">
      {forced && <Notice tone="warn">Your password is temporary. Choose your own to continue.</Notice>}
      <section className="flex flex-wrap items-center gap-x-10 gap-y-5 pb-8">
        <div className="flex min-w-0 items-center gap-4">{me ? <Avatar name={me.user.name} size={64} /> : <div className="skeleton h-16 w-16 rounded-full" />}<div className="min-w-0"><p className="title-2 font-semibold">{me?.user.name}</p><p className="break-all text-soft">{me?.user.email}</p></div></div>
        <dl className="flex flex-wrap gap-x-10 gap-y-3"><div><dt className="label">Role</dt><dd className="font-semibold">{me?.user.roleLabel}</dd></div><div className="max-w-sm"><dt className="label">Can see</dt><dd className="font-semibold">{me ? sees : ''}</dd></div></dl>
      </section>
      <Section title="Password" about="Changing it signs you out everywhere else."><PasswordForm forced={forced} onDone={() => { if (forced) { forgetMe(); router.replace('/'); router.refresh(); } }} /></Section>
      <Section title="Two-step verification" about="A code from your phone, as well as your password."><TwoStep /></Section>
      <Section title="Your devices" about="Sign out of anything you do not recognise."><Devices /></Section>
    </SettingsShell>
  );
}
export default function AccountPage() { return <Suspense><Account /></Suspense>; }
