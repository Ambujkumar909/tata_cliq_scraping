'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, KeyRound, Smartphone } from 'lucide-react';
import { auth, AuthError } from '../../lib/auth';
import { AuthShell, AuthHeading, Field, PasswordField, PrimaryButton, TextButton, Notice, CodeInput } from '../../components/auth/kit';

/** Only same-site paths: a crafted ?next= must never bounce someone to another site. */
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/\\') ? n : '/');

function useCountdown(until: string | null) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!until) return setLeft(0);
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
  const next = safeNext(params.get('next'));
  const still = useReducedMotion();
  const [step, setStep] = useState<'password' | 'mfa'>('password');
  const [email, setEmail] = useState(params.get('email') || '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [challenge, setChallenge] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [codeError, setCodeError] = useState(0);
  const [forgot, setForgot] = useState(false);
  const left = useCountdown(lockedUntil);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    auth.status().then((s) => { if (s.setupRequired) router.replace('/setup'); }).catch(() => {});
    (params.get('email') ? document.querySelector<HTMLInputElement>('input[name=password]') : emailRef.current)?.focus();
  }, [router]);
  useEffect(() => { if (lockedUntil && left === 0) { setLockedUntil(null); setError(null); } }, [left, lockedUntil]);

  const done = (r: { mustChangePassword: boolean }) => {
    router.replace(r.mustChangePassword ? '/account?force=1' : next);
    router.refresh();
  };

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      const r = await auth.login(email, password, remember);
      if ('mfaRequired' in r) { setChallenge(r.challenge); setStep('mfa'); setPassword(''); }
      else done(r);
    } catch (err) {
      const a = err as AuthError;
      if (a.code === 'locked') setLockedUntil(a.data.until);
      if (a.code === 'invalid_credentials') { setPassword(''); document.querySelector<HTMLInputElement>('input[name=password]')?.focus(); }
      setError(a.message);
    } finally { setBusy(false); }
  }

  async function submitCode(code: { code?: string; recoveryCode?: string }) {
    setError(null); setBusy(true);
    try {
      done(await auth.mfa(challenge, code));
    } catch (err) {
      const a = err as AuthError;
      if (a.code === 'challenge_expired') { setStep('password'); setChallenge(''); }
      setError(a.message);
      setCodeError((n) => n + 1);
    } finally { setBusy(false); }
  }

  const mmss = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
  const slide = still ? {} : { initial: { opacity: 0, x: 24 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: -24 }, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } };

  return (
    <AuthShell>
      <AnimatePresence mode="wait" initial={false}>
        {step === 'password' ? (
          <motion.div key="password" {...slide}>
            <AuthHeading title="Sign in" subtitle="Welcome back. Sign in to your PriceLens workspace." />
            {params.get('reset') === '1' && !error && <Notice tone="success">Password saved. Sign in with it now.</Notice>}
            {error && (
              <Notice id="login-error">
                {lockedUntil && left > 0 ? <>Too many attempts. Try again in <span className="font-semibold tabular-nums">{mmss}</span>, or ask an admin to unlock your account.</> : error}
              </Notice>
            )}
            <form onSubmit={submitPassword} noValidate aria-describedby={error ? 'login-error' : undefined}>
              <Field
                ref={emailRef} label="Email" type="email" name="username" autoComplete="username" inputMode="email"
                value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@company.com" error={Boolean(error) && !lockedUntil}
              />
              <PasswordField
                label="Password" name="password" autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} required error={Boolean(error) && !lockedUntil}
                trailing={<TextButton onClick={() => setForgot((f) => !f)} aria-expanded={forgot}>Forgot password?</TextButton>}
              />
              <AnimatePresence>
                {forgot && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                    <Notice tone="info">Ask your workspace admin for a reset link. It lets you choose a new password and works once, for one hour.</Notice>
                  </motion.div>
                )}
              </AnimatePresence>
              <label className="mb-6 flex cursor-pointer select-none items-center gap-3 rounded-lg py-1 text-sm text-slate-600 dark:text-white/70">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-[18px] w-[18px] rounded border-slate-300 accent-cliq dark:border-white/20" />
                Keep me signed in on this device for 30 days
              </label>
              <PrimaryButton type="submit" loading={busy} disabled={!email || !password || left > 0}>
                {left > 0 ? `Locked · ${mmss}` : busy ? 'Signing in…' : 'Sign in'}
              </PrimaryButton>
            </form>
          </motion.div>
        ) : (
          <motion.div key="mfa" {...slide}>
            <button type="button" onClick={() => { setStep('password'); setError(null); }} className="mb-6 inline-flex items-center gap-1.5 rounded-md text-sm text-slate-500 transition hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cliq/40 dark:text-white/50 dark:hover:text-white">
              <ArrowLeft size={16} /> Back
            </button>
            <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-cliq/10 text-cliq dark:bg-cliq/15 dark:text-cliq-soft">
              {useRecovery ? <KeyRound size={22} /> : <Smartphone size={22} />}
            </div>
            <AuthHeading
              title={useRecovery ? 'Use a recovery code' : 'Two-step verification'}
              subtitle={useRecovery ? 'Enter one of the ten codes you saved when you turned on two-step verification. Each works once.' : <>Enter the 6-digit code from your authenticator app for <span className="font-medium text-slate-700 dark:text-white/80">{email}</span>.</>}
            />
            {error && <Notice>{error}</Notice>}
            {useRecovery ? (
              <form onSubmit={(e) => { e.preventDefault(); submitCode({ recoveryCode: recovery }); }}>
                <Field label="Recovery code" value={recovery} onChange={(e) => setRecovery(e.target.value.toUpperCase())} placeholder="XXXXX-XXXXX" autoComplete="off" autoFocus className="font-mono tracking-widest" />
                <PrimaryButton type="submit" loading={busy} disabled={recovery.replace(/\W/g, '').length < 10}>Verify</PrimaryButton>
              </form>
            ) : (
              <>
                <CodeInput onComplete={(c) => submitCode({ code: c })} disabled={busy} error={codeError > 0 && Boolean(error)} key={codeError} />
                <p className="mt-4 text-xs text-slate-500 dark:text-white/45">Codes refresh every 30 seconds. {busy && <span className="font-medium">Checking…</span>}</p>
              </>
            )}
            <div className="mt-8 border-t border-slate-200 pt-5 dark:border-white/10">
              <TextButton onClick={() => { setUseRecovery((u) => !u); setError(null); }}>
                {useRecovery ? 'Use your authenticator app instead' : 'Lost your phone? Use a recovery code'}
              </TextButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthShell>
  );
}

export default function LoginPage() {
  return <Suspense><Login /></Suspense>;
}
