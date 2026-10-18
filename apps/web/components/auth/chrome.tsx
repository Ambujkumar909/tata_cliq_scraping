'use client';
/** Signed-in chrome: who you are, where you can go, and signing out. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { LogOut, UserCog, Users, ScrollText, ChevronDown, ShieldCheck } from 'lucide-react';
import { auth, type Me } from '../../lib/auth';
import { Logo } from '../ui';
import { ThemeToggle } from '../ThemeToggle';

let cached: Promise<Me> | null = null;
/** The signed-in user, fetched once per page load and shared. */
export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let live = true;
    (cached ??= auth.me()).then((m) => { if (live) setMe(m); }).catch(() => { cached = null; });
    return () => { live = false; };
  }, []);
  return me;
}
export const canDo = (me: Me | null, p: string) => Boolean(me?.permissions.includes(p));

export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  return (
    <span style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden
      className="grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-cliq to-ajio font-display font-semibold text-white">{initials || '?'}</span>
  );
}

export function UserMenu() {
  const me = useMe();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!me) return <div className="h-9 w-9 animate-pulse rounded-full bg-slate-200 dark:bg-white/10" aria-hidden />;

  const signOut = async () => { await auth.logout().catch(() => {}); router.replace('/login'); router.refresh(); };
  const items = [
    { href: '/account', label: 'Account & security', icon: UserCog, show: true },
    { href: '/admin/users', label: 'Users & access', icon: Users, show: canDo(me, 'users:manage') },
    { href: '/admin/audit', label: 'Audit log', icon: ScrollText, show: canDo(me, 'audit:read') },
  ].filter((i) => i.show);

  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cliq/40 dark:hover:bg-white/[0.06]">
        <Avatar name={me.user.name} />
        <span className="hidden text-sm font-medium text-slate-700 dark:text-white/80 sm:block">{me.user.name.split(' ')[0]}</span>
        <ChevronDown size={14} className={`text-slate-400 transition ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="menu" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.15 }}
            className="absolute right-0 z-50 mt-2 w-72 origin-top-right overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-glow dark:border-white/10 dark:bg-ink-900">
            <div className="flex items-center gap-3 border-b border-slate-100 p-4 dark:border-white/[0.06]">
              <Avatar name={me.user.name} size={40} />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">{me.user.name}</div>
                <div className="truncate text-xs text-slate-500 dark:text-white/50">{me.user.email}</div>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className="chip bg-cliq/10 !px-2 !py-0.5 text-[11px] text-cliq dark:text-cliq-soft">{me.user.roleLabel}</span>
                  {me.user.mfa && <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400"><ShieldCheck size={12} /> 2-step on</span>}
                </div>
              </div>
            </div>
            <div className="p-1.5">
              {items.map(({ href, label, icon: I }) => (
                <Link key={href} href={href} role="menuitem" onClick={() => setOpen(false)}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-700 transition hover:bg-slate-100 focus-visible:bg-slate-100 focus-visible:outline-none dark:text-white/80 dark:hover:bg-white/[0.06] dark:focus-visible:bg-white/[0.06]">
                  <I size={16} className="text-slate-400 dark:text-white/40" /> {label}
                </Link>
              ))}
              <button role="menuitem" onClick={signOut}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-rose-600 transition hover:bg-rose-50 focus-visible:bg-rose-50 focus-visible:outline-none dark:text-rose-300 dark:hover:bg-rose-500/10">
                <LogOut size={16} /> Sign out
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Frame for the account and admin pages. */
export function SettingsShell({ title, subtitle, actions, children, need }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; need?: string }) {
  const me = useMe();
  const denied = Boolean(need && me && !canDo(me, need));
  const path = usePathname();
  const tabs = [
    { href: '/account', label: 'Account', show: true },
    { href: '/admin/users', label: 'Users & access', show: canDo(me, 'users:manage') },
    { href: '/admin/audit', label: 'Audit log', show: canDo(me, 'audit:read') },
  ].filter((t) => t.show);
  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <nav className="flex items-center justify-between py-5">
        <Link href="/" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cliq/40"><Logo /></Link>
        <div className="flex items-center gap-2"><ThemeToggle /><UserMenu /></div>
      </nav>
      <div className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 dark:border-white/10" role="tablist">
        {tabs.map((t) => (
          <Link key={t.href} href={t.href} role="tab" aria-selected={path === t.href}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition ${path === t.href ? 'border-cliq text-slate-900 dark:text-white' : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-white/50 dark:hover:text-white/80'}`}>
            {t.label}
          </Link>
        ))}
      </div>
      {denied ? (
        <div className="glass mx-auto mt-16 max-w-md rounded-3xl p-10 text-center">
          <div className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-slate-500/10 text-slate-500 dark:text-white/50"><ShieldCheck size={26} /></div>
          <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-white">You don&apos;t have access to {title.toLowerCase()}</h1>
          <p className="mt-2 text-sm text-slate-500 dark:text-white/55">Your role ({me?.user.roleLabel}) does not include this. Ask an admin if you need it.</p>
          <Link href="/" className="mt-6 inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-cliq to-myntra px-5 text-sm font-semibold text-white">Back to PriceLens</Link>
        </div>
      ) : (<>
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-slate-500 dark:text-white/55">{subtitle}</p>}
        </div>
        {actions}
      </header>
      {children}
      </>)}
    </div>
  );
}

export const card = 'glass rounded-2xl p-6';
export const btn = 'inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-4 disabled:cursor-not-allowed disabled:opacity-50';
export const btnPrimary = `${btn} bg-gradient-to-r from-cliq to-myntra text-white shadow-glow-cliq hover:brightness-110 focus-visible:ring-cliq/30`;
export const btnGhost = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus-visible:ring-slate-300/40 dark:border-white/15 dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.08]`;
export const btnDanger = `${btn} border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 focus-visible:ring-rose-300/40 dark:border-rose-500/25 dark:bg-transparent dark:text-rose-300 dark:hover:bg-rose-500/10`;

export function when(iso: string | null) {
  if (!iso) return 'Never';
  const d = Date.now() - Date.parse(iso);
  if (d < 60_000) return 'Just now';
  if (d < 3600_000) return `${Math.round(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.round(d / 3600_000)} h ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function device(ua: string | null) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
