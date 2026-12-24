'use client';
/**
 * The sign-in pages' frame and their fields. Every field has a real label,
 * errors are announced and tied to their field, and focus is always visible.
 */
import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Check, Eye, EyeOff } from 'lucide-react';
import { Busy } from '../ui';
import { ThemeToggle } from '../ThemeToggle';

/** One page on the silk: what this is, the form, and one closing line for whoever is stuck. */
export function AuthPage({ title, lead, foot, children }: { title: string; lead?: ReactNode; foot?: ReactNode; children?: ReactNode }) {
  return (
    <main className="silk-page">
      <div className="silk-panel">
        <header className="silk-head"><span className="silk-name">PriceLens<span className="sr"> for Tata CLiQ</span></span><ThemeToggle before /></header>
        <div className="silk-body">
          <h1 className="silk-title">{title}</h1>
          {lead && <p className="mb-7 text-pretty text-[15px] text-soft">{lead}</p>}
          {children}
          {foot && <div className="mt-5 text-pretty text-[15px] text-soft">{foot}</div>}
        </div>
      </div>
    </main>
  );
}

/** A question and, on request, its answer. The page scrolls so the answer is in view. */
export function Help({ ask, act, children }: { ask: string; act: string; children: ReactNode }) {
  return (
    <details onToggle={(e) => { if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' }); }}>
      <summary className="inline-flex min-h-[44px] cursor-pointer list-none flex-wrap items-center gap-x-1.5">{ask} <span className="font-medium text-ink underline decoration-edge underline-offset-4">{act}</span></summary>
      <div className="grid gap-3 pb-1 pt-1">{children}</div>
    </details>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: boolean; trailing?: ReactNode };
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, trailing, id, className = '', ...rest }, ref) {
  const auto = useId(), fid = id || auto;
  return (
    <div className="mb-5">
      <div className="mb-1.5 flex items-baseline justify-between gap-3"><label htmlFor={fid} className="text-[15px] font-semibold">{label}</label>{trailing}</div>
      <input ref={ref} id={fid} aria-invalid={error || undefined} aria-describedby={hint ? `${fid}-hint` : undefined} className={`field ${className}`} {...rest} />
      {hint && <p id={`${fid}-hint`} role={error ? 'alert' : undefined} className={`mt-1.5 text-[15px] ${error ? 'text-lose' : 'text-mute'}`}>{hint}</p>}
    </div>
  );
});

export const PasswordField = forwardRef<HTMLInputElement, Omit<FieldProps, 'type'>>(function PasswordField({ label, hint, error, trailing, ...rest }, ref) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.('CapsLock') ?? false);
  return (
    <div className="mb-5">
      <div className="mb-1.5 flex items-baseline justify-between gap-3"><label htmlFor={id} className="text-[15px] font-semibold">{label}</label>{trailing}</div>
      <div className="relative">
        <input ref={ref} id={id} type={shown ? 'text' : 'password'} aria-invalid={error || undefined} aria-describedby={`${id}-caps${hint ? ` ${id}-hint` : ''}`}
          onKeyDown={onKey} onKeyUp={onKey} className="field !pr-14" spellCheck={false} autoCapitalize="none" {...rest} />
        <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} className="btn btn-bare btn-icon absolute right-0.5 top-0.5">{shown ? <EyeOff size={19} /> : <Eye size={19} />}</button>
      </div>
      <p id={`${id}-caps`} aria-live="polite" className="text-[14px] text-warn">{caps && <span className="mt-1.5 block">Caps Lock is on.</span>}</p>
      {hint && <p id={`${id}-hint`} role={error ? 'alert' : undefined} className={`mt-1.5 text-[15px] ${error ? 'text-lose' : 'text-mute'}`}>{hint}</p>}
    </div>
  );
});

/** The rules the server enforces (auth/crypto.mjs), shown while typing so nobody meets them first as an error. */
export function passwordChecks(pw: string, { email = '', name = '' } = {}) {
  const parts = [email.split('@')[0], ...name.split(/\s+/)].map((s) => s.toLowerCase()).filter((s) => s.length >= 4);
  return [
    { ok: pw.length >= 12, label: 'At least 12 characters. A sentence works well.' },
    { ok: pw.length > 0 && !parts.some((p) => pw.toLowerCase().includes(p)), label: 'Without your name or email' },
    { ok: pw.length >= 12 && !/^(.)\1+$/.test(pw) && !/^(password|qwerty|123456|admin|welcome|letmein|changeme)/i.test(pw), label: 'Not one that is easy to guess' },
  ];
}
export function PasswordRules({ password, email, name }: { password: string; email?: string; name?: string }) {
  return (
    <ul className="-mt-2 mb-6 grid gap-1 text-[15px]" aria-live="polite">
      {passwordChecks(password, { email, name }).map((c) => <li key={c.label} className={`flex items-center gap-2 ${c.ok ? 'text-win' : 'text-soft'}`}><span className="grid w-4 flex-none place-items-center" aria-hidden>{c.ok ? <Check size={16} /> : <span className="h-px w-2.5 bg-edge" />}</span>{c.label}<span className="sr">{c.ok ? ', done' : ', not yet'}</span></li>)}
    </ul>
  );
}

/** One box for each digit. Takes a pasted or suggested code whole, and submits when full. */
export function CodeInput({ onComplete, disabled, error }: { onComplete: (code: string) => void; disabled?: boolean; error?: boolean }) {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''));
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => { boxes.current[0]?.focus(); }, []);
  useEffect(() => { if (error) { setDigits(Array(6).fill('')); boxes.current[0]?.focus(); } }, [error]);
  const set = (next: string[]) => { setDigits(next); if (next.every(Boolean)) onComplete(next.join('')); };
  const change = (i: number, v: string) => {
    const only = v.replace(/\D/g, ''), next = [...digits];
    if (only.length > 1) {
      only.slice(0, 6 - i).split('').forEach((d, k) => { next[i + k] = d; });
      set(next); boxes.current[Math.min(i + only.length, 5)]?.focus();
      return;
    }
    next[i] = only; set(next);
    if (only && i < 5) boxes.current[i + 1]?.focus();
  };
  const key = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === 'Backspace' && !digits[i]) || e.key === 'ArrowLeft') boxes.current[i - 1]?.focus();
    if (e.key === 'ArrowRight') boxes.current[i + 1]?.focus();
  };
  return (
    <div role="group" aria-label="Six-digit code" className="flex gap-2">
      {digits.map((d, i) => (
        <input key={i} ref={(el) => { boxes.current[i] = el; }} value={d} disabled={disabled} onChange={(e) => change(i, e.target.value)} onKeyDown={(e) => key(i, e)} onFocus={(e) => e.target.select()}
          inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={6} aria-label={`Digit ${i + 1}`} aria-invalid={error || undefined} className="field price !min-h-[60px] min-w-0 flex-1 !px-0 text-center !text-[26px]" />
      ))}
    </div>
  );
}

export function SubmitButton({ children, loading, disabled, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return <button type="submit" {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className="btn btn-main !min-h-[52px] w-full text-[16px]">{loading && <Busy />}{children}</button>;
}
export function TextButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...rest} className="-my-2 inline-flex min-h-[44px] items-center text-[15px] font-semibold underline decoration-edge underline-offset-4 hover:decoration-ink">{children}</button>;
}
