'use client';
/** First run: the owner's account, claimed with the code from the server's log. */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { auth } from '@/lib/auth';
import { errorFrom } from '@/lib/messages';
import { AuthPage, Field, PasswordField, PasswordRules, SubmitButton, passwordChecks } from '@/components/auth/kit';
import { Notice } from '@/components/ui';

export default function SetupPage() {
  const router = useRouter();
  const [f, setF] = useState({ code: '', name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { auth.status().then((s) => { if (!s.setupRequired) router.replace('/login'); }).catch(() => {}); }, [router]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const ready = f.code && f.email && passwordChecks(f.password, f).every((c) => c.ok);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await auth.setup(f); router.replace('/'); router.refresh(); } catch (err) { setError(errorFrom(err)); } finally { setBusy(false); }
  }
  return (
    <AuthPage title="Set up PriceLens" lead="You are the first one in. Make the owner’s account, then invite everyone else and decide which brands and categories each of them sees.">
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} noValidate>
        <Field label="Setup code" hint="It is in the server’s log, printed the first time PriceLens starts." value={f.code} onChange={set('code')} autoComplete="off" autoFocus required className="num uppercase tracking-[.12em]" />
        <Field label="Your name" value={f.name} onChange={set('name')} autoComplete="name" required />
        <Field label="Work email" type="email" value={f.email} onChange={set('email')} autoComplete="username" required />
        <PasswordField label="Password" value={f.password} onChange={set('password')} autoComplete="new-password" required />
        <PasswordRules password={f.password} email={f.email} name={f.name} />
        <SubmitButton loading={busy} disabled={!ready}>Make the owner’s account</SubmitButton>
      </form>
    </AuthPage>
  );
}
