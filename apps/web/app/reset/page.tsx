'use client';
/** An invitation or a reset link: choose a password, then sign in with it. */
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { auth, type AuthError } from '@/lib/auth';
import { errorFrom } from '@/lib/messages';
import { AuthPage, PasswordField, PasswordRules, SubmitButton, passwordChecks } from '@/components/auth/kit';
import { Notice } from '@/components/ui';

function Reset() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get('token') || '', invited = params.get('invite') === '1';
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dead, setDead] = useState<'incomplete' | 'expired' | null>(token ? null : 'incomplete');
  const mismatch = again.length > 0 && again !== pw;
  const ready = passwordChecks(pw).every((c) => c.ok) && pw === again;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { const r = await auth.reset(token, pw); router.replace(`/login?email=${encodeURIComponent(r.email)}&reset=1`); } catch (err) { if ((err as AuthError).code === 'link_expired') setDead('expired'); else setError(errorFrom(err)); setBusy(false); }
  }
  if (dead) {
    return (
      <AuthPage title={dead === 'expired' ? 'Link expired' : 'Incomplete link'} lead={dead === 'expired' ? 'Each link works once, and only for a limited time. This one has been used or has run out.' : 'Part of the address is missing, so it cannot be opened. Copy the whole link from the message and open it again.'}
        notes={[{ title: 'Need a new one?', text: 'Ask the person who sent it. Making another takes them a few seconds.' }]}>
        <Link href="/login" className="btn btn-main !min-h-[52px] w-full text-[16px]">Go to sign in</Link>
      </AuthPage>
    );
  }
  return (
    <AuthPage title={invited ? 'Join PriceLens' : 'New password'} lead={invited ? 'You have been invited. Choose a password and your account is ready.' : 'Choose a new password. Saving it signs you out everywhere else.'}
      notes={invited ? [{ title: 'What is PriceLens?', text: 'It finds the same product on Tata CLiQ, Myntra and Ajio, and shows who sells it for less.' }, { title: 'What happens next', text: 'You sign in with the email this invitation was sent for.' }] : [{ title: 'Did not ask for this?', text: 'Leave this page and tell your admin. Your old password still works until a new one is saved.' }]}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} noValidate>
        <PasswordField label="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required autoFocus />
        <PasswordRules password={pw} />
        <PasswordField label="Type it once more" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required error={mismatch && again.length >= pw.length} hint={mismatch && again.length >= pw.length ? 'The two do not match yet.' : undefined} />
        <SubmitButton loading={busy} disabled={!ready}>{invited ? 'Create my account' : 'Save the password'}</SubmitButton>
      </form>
    </AuthPage>
  );
}
export default function ResetPage() { return <Suspense><Reset /></Suspense>; }
