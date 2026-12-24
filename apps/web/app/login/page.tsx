'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { auth, type AuthError } from '@/lib/auth';
import { forgetMe } from '@/lib/me';
import { errorFrom } from '@/lib/messages';
import { AuthPage, CodeInput, Field, PasswordField, SubmitButton, TextButton } from '@/components/auth/kit';
import { Busy, Notice } from '@/components/ui';

/** Only same-site paths: a crafted ?next= must never send someone to another site. */
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '/');

function useCountdown(until: string | null) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!until) { setLeft(0); return undefined; }
    const tick = () => setLeft(Math.max(0, Date.parse(until) - Date.now()));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [until]);
  return left;
}

function Login() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [email, setEmail] = useState(params.get('email') || '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  // Which box an error belongs beside; none for errors about the whole attempt.
  const [wrong, setWrong] = useState<'email' | 'password' | null>(null);
  const left = useCountdown(lockedUntil);
  const locked = Boolean(lockedUntil) && left > 0;
  const emailBox = useRef<HTMLInputElement>(null), passwordBox = useRef<HTMLInputElement>(null);

  useEffect(() => {
    auth.status().then((s) => { if (s.setupRequired) router.replace('/setup'); }).catch(() => {});
    (params.get('email') ? passwordBox : emailBox).current?.focus();
  // Runs once, on arrival.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (lockedUntil && Date.parse(lockedUntil) <= Date.now()) { setLockedUntil(null); setError(null); } }, [left, lockedUntil]);

  const enter = (r: { mustChangePassword: boolean }) => {
    forgetMe();
    router.replace(r.mustChangePassword ? '/account?force=1' : safeNext(params.get('next')));
    router.refresh();
  };
  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (locked || busy) return;
    const say = (box: 'email' | 'password', text: string) => { setWrong(box); setError(text); (box === 'email' ? emailBox : passwordBox).current?.focus(); };
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { say('email', email.trim() ? 'That is not a full email address.' : 'Enter your work email.'); return; }
    if (!password) { say('password', 'Enter your password.'); return; }
    setError(null); setWrong(null); setBusy(true);
    try {
      const r = await auth.login(email.trim(), password, remember);
      if ('mfaRequired' in r) { setChallenge(r.challenge); setStep('code'); setPassword(''); } else enter(r);
    } catch (err) {
      const a = err as AuthError;
      // The same words and the same pause whether or not the email has an account.
      if (a.code === 'locked' || a.code === 'too_many') { setLockedUntil(a.data?.until ?? new Date(Date.now() + 15 * 60_000).toISOString()); setPassword(''); return; }
      if (a.code === 'invalid_credentials') { setPassword(''); say('password', 'The email or the password is not right. Check both and try again.'); } else setError(errorFrom(err));
    } finally { setBusy(false); }
  }
  async function submitCode(code: { code?: string; recoveryCode?: string }) {
    setError(null); setBusy(true);
    try { enter(await auth.mfa(challenge, code)); } catch (err) {
      if ((err as AuthError).code === 'challenge_expired') { setStep('password'); setChallenge(''); }
      setError(errorFrom(err)); setTries((n) => n + 1);
    } finally { setBusy(false); }
  }

  const clock = left >= 3600_000 ? `${Math.floor(left / 3600_000)} h ${Math.floor((left % 3600_000) / 60_000)} min` : `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
  if (step === 'code') {
    return (
      <AuthPage title={recovering ? 'Recovery code' : 'Your code'} lead={recovering ? 'Enter one of the ten codes you saved when you turned on two-step verification. Each works once.' : <>Open your authenticator app and enter the six digits for <b className="break-words font-semibold text-ink">{email}</b>.</>}
        notes={[recovering ? { title: 'No codes left?', text: 'An admin can turn off two-step verification for you after checking it is really you.' } : { title: 'The code changes', text: 'A new one appears every 30 seconds. If one is refused, use the next.' }]}>
        {error && <Notice>{error}</Notice>}
        {recovering ? (
          <form onSubmit={(e) => { e.preventDefault(); submitCode({ recoveryCode: recovery }); }}>
            <Field label="Recovery code" value={recovery} onChange={(e) => setRecovery(e.target.value.toUpperCase())} autoComplete="off" autoFocus className="num tracking-[.12em]" />
            <SubmitButton loading={busy} disabled={recovery.replace(/\W/g, '').length < 10}>Sign in</SubmitButton>
          </form>
        ) : (
          <>
            <CodeInput key={tries} onComplete={(c) => submitCode({ code: c })} disabled={busy} error={tries > 0 && Boolean(error)} />
            <p className="mt-4 flex min-h-[24px] items-center gap-2 text-[15px] text-soft" role="status">{busy && <><Busy size={16} /> Checking the code</>}</p>
          </>
        )}
        <div className="mt-5 flex flex-wrap gap-x-7">
          <TextButton onClick={() => { setRecovering((u) => !u); setError(null); }}>{recovering ? 'Use the app instead' : 'Use a recovery code'}</TextButton>
          <TextButton onClick={() => { setStep('password'); setRecovering(false); setError(null); }}>Start again</TextButton>
        </div>
      </AuthPage>
    );
  }
  return (
    <AuthPage title="Sign in"
      notes={locked ? [{ title: 'Why is it paused?', text: 'Several wrong tries in a row pause sign-in for any email address. If that was not you, tell your admin.' }, { title: 'In a hurry?', text: 'An admin can end the pause for you.' }]
        : [{ title: 'Forgot your password?', text: 'Ask the person who invited you. They can send a link that sets a new one.' }, { title: 'New here?', text: 'Accounts are by invitation. Open the link you were sent and choose a password.' }]}>
      {params.get('reset') === '1' && !error && <Notice tone="success">Your password is saved. Sign in with it now.</Notice>}
      {error && !wrong && !locked && <Notice>{error}</Notice>}
      {locked && <Notice tone="warn">Sign-in is paused after too many tries. <span aria-hidden>Try again in <b className="num">{clock}</b>.</span><span className="sr">Try again at {new Date(lockedUntil!).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.</span></Notice>}
      <form onSubmit={submitPassword} noValidate>
        <Field ref={emailBox} label="Work email" type="email" name="username" autoComplete="username" inputMode="email" value={email} onChange={(e) => { setEmail(e.target.value); setLockedUntil(null); if (wrong) { setWrong(null); setError(null); } }} required error={wrong === 'email'} hint={wrong === 'email' ? error : undefined} />
        <PasswordField ref={passwordBox} label="Password" name="password" autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); if (wrong && e.target.value) { setWrong(null); setError(null); } }} required error={wrong === 'password'} hint={wrong === 'password' ? error : undefined} />
        <label className="mb-5 flex min-h-[44px] cursor-pointer select-none items-center gap-3 text-[15px]"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="tick" />Keep me signed in here for 30 days</label>
        <SubmitButton loading={busy} disabled={locked}>{busy ? 'Signing in' : 'Sign in'}</SubmitButton>
      </form>
    </AuthPage>
  );
}
export default function LoginPage() { return <Suspense><Login /></Suspense>; }
