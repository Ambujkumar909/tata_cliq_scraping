'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Crown } from 'lucide-react';
import { auth, AuthError } from '../../lib/auth';
import { AuthShell, AuthHeading, Field, PasswordField, PrimaryButton, Notice, StrengthMeter, passwordChecks } from '../../components/auth/kit';

/** First run: the owner account, claimed with the code from the server log. */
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
    try { await auth.setup(f); router.replace('/'); router.refresh(); }
    catch (err) { setError((err as AuthError).message); }
    finally { setBusy(false); }
  }

  return (
    <AuthShell>
      <div className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-gold/15 text-amber-600 dark:text-gold"><Crown size={22} /></div>
      <AuthHeading title="Set up your workspace" subtitle="Create the owner account. The owner can invite everyone else and decide what each person may see." />
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} noValidate>
        <Field label="Setup code" value={f.code} onChange={set('code')} placeholder="XXXX-XXXX-XXXX" autoComplete="off" required className="font-mono uppercase tracking-widest"
          hint="Printed in the server log when PriceLens started for the first time." />
        <Field label="Your name" value={f.name} onChange={set('name')} autoComplete="name" required />
        <Field label="Work email" type="email" value={f.email} onChange={set('email')} autoComplete="username" required />
        <PasswordField label="Password" value={f.password} onChange={set('password')} autoComplete="new-password" required />
        <StrengthMeter password={f.password} email={f.email} name={f.name} />
        <PrimaryButton type="submit" loading={busy} disabled={!ready}>Create owner account</PrimaryButton>
      </form>
    </AuthShell>
  );
}
