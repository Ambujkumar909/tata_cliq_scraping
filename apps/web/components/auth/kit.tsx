'use client';
/**
 * The sign-in surfaces: the split-screen shell and its form controls.
 * Accessibility is part of the design here, not a pass after it: every field
 * has a real label, errors are announced (aria-live) and tied to their field,
 * focus is always visible, targets are 44 px, and motion stops for people who
 * asked their system for less of it.
 */
import { forwardRef, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Eye, EyeOff, Loader2, ShieldCheck, Lock, ScrollText, AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Logo } from '../ui';
import { ThemeToggle } from '../ThemeToggle';

// ── Shell ─────────────────────────────────────────────────────
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="relative grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <BrandPanel />
      <section className="relative flex flex-col px-5 py-6 sm:px-10">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="lg:hidden"><Logo /></div>
          <ThemeToggle />
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[420px]">{children}</div>
        </div>
        <p className="text-center text-xs text-slate-400 dark:text-white/30">
          Protected workspace · access is logged
        </p>
      </section>
    </main>
  );
}

const PRICES = [
  { name: 'Tata CLIQ', color: 'bg-cliq', price: 2039, delay: 0 },
  { name: 'Myntra', color: 'bg-myntra', price: 1979, delay: 0.15 },
  { name: 'Ajio', color: 'bg-ajio', price: 2045, delay: 0.3 },
];

/** The left half: what PriceLens is, shown rather than told, and why to trust it. */
function BrandPanel() {
  const still = useReducedMotion();
  return (
    <aside className="relative hidden overflow-hidden bg-ink-950 p-12 text-white lg:flex lg:flex-col">
      <div aria-hidden className="absolute inset-0 opacity-[0.35] [background-image:linear-gradient(rgba(255,255,255,.06)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.06)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
      <div aria-hidden className="absolute -left-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-cliq/30 blur-[120px]" />
      <div aria-hidden className="absolute -bottom-40 right-0 h-[26rem] w-[26rem] rounded-full bg-ajio/25 blur-[120px]" />

      <div className="relative [&_*]:!text-white [&_.text-slate-400]:!text-white/50"><Logo /></div>

      <div className="relative mt-auto mb-auto max-w-md">
        <h1 className="font-display text-4xl font-bold leading-[1.1] tracking-tight text-balance">
          Know exactly where you win, and where you&apos;re undercut.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-white/60">
          The same product, matched to the exact listing on Myntra and Ajio, priced side by side.
        </p>

        {/* One product, three prices, converging on the match. */}
        <div className="mt-10 rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-xl">
          <div className="flex items-center justify-between text-xs text-white/50">
            <span>U.S. Polo Assn. · Connor Bootcut Jeans</span>
            <span className="inline-flex items-center gap-1 text-emerald-400"><CheckCircle2 size={13} /> Exact match</span>
          </div>
          <div className="mt-4 space-y-3">
            {PRICES.map((p) => (
              <div key={p.name} className="flex items-center gap-3">
                <span className="w-20 text-sm text-white/70">{p.name}</span>
                <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-white/10">
                  <motion.div
                    className={`absolute inset-y-0 left-0 rounded-full ${p.color}`}
                    initial={{ width: still ? `${(p.price / 2100) * 100}%` : '0%' }}
                    animate={{ width: `${(p.price / 2100) * 100}%` }}
                    transition={{ duration: 1.1, delay: 0.4 + p.delay, ease: [0.22, 1, 0.36, 1] }}
                  />
                </div>
                <span className="w-16 text-right font-display text-sm font-semibold tabular-nums">₹{p.price.toLocaleString('en-IN')}</span>
              </div>
            ))}
          </div>
          <motion.p
            className="mt-4 rounded-lg bg-white/[0.06] px-3 py-2 text-xs text-white/70"
            initial={{ opacity: still ? 1 : 0, y: still ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.5, duration: 0.5 }}
          >
            Myntra is <span className="font-semibold text-white">₹60 cheaper</span>. Same photo, same MRP, same product.
          </motion.p>
        </div>
      </div>

      <ul className="relative grid grid-cols-3 gap-4 text-xs text-white/60">
        {[[ShieldCheck, 'Two-factor sign-in'], [Lock, 'Encrypted sessions'], [ScrollText, 'Every action audited']].map(([Icon, label]) => {
          const I = Icon as typeof ShieldCheck;
          return <li key={label as string} className="flex items-center gap-2"><I size={15} className="shrink-0 text-white/80" />{label as string}</li>;
        })}
      </ul>
    </aside>
  );
}

// ── Headings and notices ─────────────────────────────────────
export function AuthHeading({ title, subtitle }: { title: string; subtitle?: ReactNode }) {
  return (
    <div className="mb-8">
      <h2 className="font-display text-[1.75rem] font-bold tracking-tight text-slate-900 dark:text-white">{title}</h2>
      {subtitle && <p className="mt-2 text-sm leading-relaxed text-slate-500 dark:text-white/55">{subtitle}</p>}
    </div>
  );
}

export function Notice({ tone = 'error', children, id }: { tone?: 'error' | 'info' | 'success'; children: ReactNode; id?: string }) {
  const still = useReducedMotion();
  const style = {
    error: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/25 dark:bg-rose-500/10 dark:text-rose-200',
    info: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-200',
  }[tone];
  const Icon = tone === 'error' ? AlertCircle : tone === 'success' ? CheckCircle2 : Info;
  return (
    <motion.div
      id={id} role={tone === 'error' ? 'alert' : 'status'}
      initial={still ? false : { opacity: 0 }}
      animate={{ opacity: 1, x: !still && tone === 'error' ? [0, -6, 6, -3, 3, 0] : 0 }} transition={{ duration: 0.35 }}
      className={`mb-5 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${style}`}
    >
      <Icon size={17} className="mt-px shrink-0" aria-hidden />
      <div className="leading-relaxed">{children}</div>
    </motion.div>
  );
}

// ── Fields ────────────────────────────────────────────────────
const inputCls = 'block h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-[15px] text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 hover:border-slate-400 focus:border-ajio focus:ring-4 focus:ring-ajio/15 aria-[invalid=true]:border-rose-500 aria-[invalid=true]:ring-rose-500/15 dark:border-white/15 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/30 dark:hover:border-white/25 dark:focus:border-ajio-soft';

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: boolean; trailing?: ReactNode };
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, trailing, id, className = '', ...rest }, ref) {
  const auto = useId();
  const fid = id || auto;
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-baseline justify-between">
        <label htmlFor={fid} className="text-sm font-medium text-slate-700 dark:text-white/80">{label}</label>
        {trailing}
      </div>
      <input ref={ref} id={fid} aria-invalid={error || undefined} aria-describedby={hint ? `${fid}-hint` : undefined} className={`${inputCls} ${className}`} {...rest} />
      {hint && <div id={`${fid}-hint`} className="mt-1.5 text-xs text-slate-500 dark:text-white/45">{hint}</div>}
    </div>
  );
});

export const PasswordField = forwardRef<HTMLInputElement, Omit<FieldProps, 'type'>>(function PasswordField({ label, hint, error, trailing, ...rest }, ref) {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const id = useId();
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.('CapsLock') ?? false);
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-baseline justify-between">
        <label htmlFor={id} className="text-sm font-medium text-slate-700 dark:text-white/80">{label}</label>
        {trailing}
      </div>
      <div className="relative">
        <input
          ref={ref} id={id} type={shown ? 'text' : 'password'} aria-invalid={error || undefined}
          aria-describedby={`${id}-caps ${hint ? `${id}-hint` : ''}`} onKeyDown={onKey} onKeyUp={onKey}
          className={`${inputCls} pr-12`} spellCheck={false} autoCapitalize="none" {...rest}
        />
        <button
          type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}
          className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-slate-400 transition hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cliq/40 dark:text-white/40 dark:hover:text-white/80"
        >
          {shown ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      <div id={`${id}-caps`} aria-live="polite" className="text-xs text-amber-600 dark:text-amber-300">
        {caps && <span className="mt-1.5 block">Caps Lock is on.</span>}
      </div>
      {hint && <div id={`${id}-hint`} className="mt-1.5 text-xs text-slate-500 dark:text-white/45">{hint}</div>}
    </div>
  );
});

// ── Password strength ───────────────────────────────────────
// The same rules the server enforces (auth/crypto.mjs passwordProblems), shown
// while typing so nobody meets them for the first time as an error.
export function passwordChecks(pw: string, { email = '', name = '' } = {}) {
  const parts = [email.split('@')[0], ...name.split(/\s+/)].map((s) => s.toLowerCase()).filter((s) => s.length >= 4);
  return [
    { ok: pw.length >= 12, label: 'At least 12 characters' },
    { ok: pw.length > 0 && !parts.some((p) => pw.toLowerCase().includes(p)), label: 'Not your name or email' },
    { ok: pw.length > 0 && !/^(.)\1+$/.test(pw) && !/^(password|qwerty|123456|admin|welcome|letmein|changeme)/i.test(pw), label: 'Not a common password' },
  ];
}
function strength(pw: string) {
  if (!pw) return 0;
  const pool = (/[a-z]/.test(pw) ? 26 : 0) + (/[A-Z]/.test(pw) ? 26 : 0) + (/\d/.test(pw) ? 10 : 0) + (/[^a-zA-Z0-9]/.test(pw) ? 33 : 0);
  const bits = pw.length * Math.log2(Math.max(pool, 2));
  return bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
}
export function StrengthMeter({ password, email, name }: { password: string; email?: string; name?: string }) {
  const s = strength(password);
  const checks = passwordChecks(password, { email, name });
  const label = ['', 'Weak', 'Fair', 'Strong', 'Excellent'][s];
  const color = ['', 'bg-rose-500', 'bg-amber-500', 'bg-emerald-500', 'bg-emerald-600'][s];
  return (
    <div className="-mt-1 mb-5" aria-live="polite">
      <div className="flex gap-1.5" aria-hidden>
        {[1, 2, 3, 4].map((i) => <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${i <= s ? color : 'bg-slate-200 dark:bg-white/10'}`} />)}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {password && <span className="font-medium text-slate-600 dark:text-white/70">{label}</span>}
        {checks.map((c) => (
          <span key={c.label} className={`inline-flex items-center gap-1 ${c.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-white/35'}`}>
            <CheckCircle2 size={12} aria-hidden /> {c.label}<span className="sr-only">{c.ok ? ' (done)' : ' (not yet)'}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ── Six-digit code ────────────────────────────────────────────
/** One box per digit: types forward, backspaces back, takes a pasted code whole, submits when full. */
export function CodeInput({ onComplete, disabled, error }: { onComplete: (code: string) => void; disabled?: boolean; error?: boolean }) {
  const [digits, setDigits] = useState<string[]>(Array(6).fill(''));
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => { refs.current[0]?.focus(); }, []);
  useEffect(() => { if (error) { setDigits(Array(6).fill('')); refs.current[0]?.focus(); } }, [error]);
  const set = (next: string[]) => {
    setDigits(next);
    if (next.every((d) => d)) onComplete(next.join(''));
  };
  const onChange = (i: number, v: string) => {
    const only = v.replace(/\D/g, '');
    if (only.length > 1) { // pasted or autofilled
      const next = [...digits];
      only.slice(0, 6 - i).split('').forEach((d, k) => { next[i + k] = d; });
      set(next);
      refs.current[Math.min(i + only.length, 5)]?.focus();
      return;
    }
    const next = [...digits]; next[i] = only; set(next);
    if (only && i < 5) refs.current[i + 1]?.focus();
  };
  const onKey = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus();
    if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
    if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus();
  };
  return (
    <div role="group" aria-label="Six-digit code" className="flex justify-between gap-2">
      {digits.map((d, i) => (
        <input
          key={i} ref={(el) => { refs.current[i] = el; }} value={d} disabled={disabled}
          onChange={(e) => onChange(i, e.target.value)} onKeyDown={(e) => onKey(i, e)} onFocus={(e) => e.target.select()}
          inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={6} aria-label={`Digit ${i + 1}`} aria-invalid={error || undefined}
          className={`h-14 w-full min-w-0 rounded-xl border bg-white text-center font-display text-2xl font-semibold tabular-nums text-slate-900 shadow-sm outline-none transition focus:border-ajio focus:ring-4 focus:ring-ajio/15 disabled:opacity-60 dark:bg-white/[0.04] dark:text-white ${error ? 'border-rose-500' : 'border-slate-300 dark:border-white/15'} ${i === 2 ? 'mr-2' : ''}`}
        />
      ))}
    </div>
  );
}

// ── Buttons ───────────────────────────────────────────────────
export function PrimaryButton({ children, loading, disabled, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button
      {...rest} disabled={disabled || loading} aria-busy={loading || undefined}
      className="group relative flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-cliq to-myntra text-[15px] font-semibold text-white shadow-glow-cliq transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cliq/30 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/25 opacity-0 blur-md group-hover:animate-sheen group-hover:opacity-100" />
      {loading && <Loader2 size={18} className="animate-spin" aria-hidden />}
      <span>{children}</span>
    </button>
  );
}

export function TextButton({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className="rounded-md text-sm font-medium text-cliq transition hover:text-cliq/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cliq/40 dark:text-cliq-soft">
      {children}
    </button>
  );
}
