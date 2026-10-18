'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PartyPopper, KeyRound } from 'lucide-react';
import { auth, AuthError } from '../../lib/auth';
import { AuthShell, AuthHeading, PasswordField, PrimaryButton, Notice, StrengthMeter, passwordChecks } from '../../components/auth/kit';

/** An invite or a reset link: choose a password, then sign in with it. */
function Reset() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get('token') || '';
  const invite = params.get('invite') === '1';
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mismatch = again.length > 0 && again !== pw;
  const ready = passwordChecks(pw).every((c) => c.ok) && pw === again;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await auth.reset(token, pw);
      router.replace(`/login?email=${encodeURIComponent(r.email)}&reset=1`);
    } catch (err) { setError((err as AuthError).message); setBusy(false); }
  }

  return (
    <AuthShell>
      <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-cliq/10 text-cliq dark:bg-cliq/15 dark:text-cliq-soft">
        {invite ? <PartyPopper size={22} /> : <KeyRound size={22} />}
      </div>
      <AuthHeading
        title={invite ? 'Welcome to PriceLens' : 'Choose a new password'}
        subtitle={invite ? 'You have been invited to the workspace. Choose a password to finish setting up your account.' : 'This link works once. Choosing a password here signs you out everywhere else.'}
      />
      {!token && <Notice>This link is incomplete. Open the full link you were sent, or ask an admin for a new one.</Notice>}
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} noValidate>
        <PasswordField label="New password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required autoFocus />
        <StrengthMeter password={pw} />
        <PasswordField label="Type it again" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required error={mismatch}
          hint={mismatch ? <span className="text-rose-600 dark:text-rose-300">The two passwords do not match.</span> : undefined} />
        <PrimaryButton type="submit" loading={busy} disabled={!token || !ready}>{invite ? 'Create my account' : 'Save password'}</PrimaryButton>
      </form>
    </AuthShell>
  );
}

export default function ResetPage() {
  return <Suspense><Reset /></Suspense>;
}
