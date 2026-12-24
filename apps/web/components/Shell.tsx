'use client';
/**
 * The frame around every signed-in screen.
 *
 *   phone   a slim top bar, and the sections as a tab bar under the thumb
 *   tablet  one top bar holding everything
 *   laptop  the sections stand in a narrow rail on the left
 *   wide    the rail opens out with full names
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Archive, ChevronDown, FileUp, LayoutGrid, LogOut, RefreshCw, ScrollText, ShieldCheck, UserCog, Users, Scale } from 'lucide-react';
import { api } from '@/lib/api';
import { auth } from '@/lib/auth';
import { canDo, forgetMe, useMe } from '@/lib/me';
import { Logo } from './ui';
import { ThemeToggle } from './ThemeToggle';

const SECTIONS = [
  { href: '/', label: 'Catalogue', icon: LayoutGrid, need: null },
  { href: '/reports', label: 'Reports', icon: Archive, need: null },
  { href: '/review', label: 'Review', icon: Scale, need: null },
  { href: '/imports', label: 'Imports', icon: FileUp, need: 'import:read' },
  { href: '/updates', label: 'Updates', icon: RefreshCw, need: null },
] as const;
const here = (path: string, href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`) || (href === '/reports' && path.startsWith('/report/')) || (href === '/review' && path === '/size-charts'));

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  return <span aria-hidden style={{ width: size, height: size, fontSize: size * 0.38 }} className="grid flex-none place-items-center rounded-full bg-act font-semibold text-on-act">{initials || '?'}</span>;
}

/** Closes on Escape and on a press outside. */
export function useDismiss(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) fn.current(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { fn.current(); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return box;
}

export function UserMenu({ up }: { up?: boolean }) {
  const me = useMe();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const box = useDismiss(open, () => setOpen(false));
  if (!me) return <span className="skeleton h-9 w-9 flex-none rounded-full" aria-hidden />;

  const signOut = async () => { await auth.logout().catch(() => {}); forgetMe(); router.replace('/login'); router.refresh(); };
  const items = [
    { href: '/account', label: 'Account and security', icon: UserCog, show: true },
    { href: '/admin/users', label: 'Users and access', icon: Users, show: canDo(me, 'users:manage') },
    { href: '/admin/audit', label: 'Audit log', icon: ScrollText, show: canDo(me, 'audit:read') },
  ].filter((i) => i.show);

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Your account: ${me.user.name}`} className="flex min-h-[44px] items-center gap-1.5 rounded-full px-1">
        <Avatar name={me.user.name} />
        <ChevronDown size={15} className={`text-mute transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className={`card absolute z-50 w-[288px] overflow-hidden shadow-float ${up ? 'bottom-full left-0 mb-2' : 'right-0 mt-2'}`}>
          <div className="flex items-center gap-3 border-b border-line p-4">
            <Avatar name={me.user.name} size={44} />
            <div className="min-w-0">
              <div className="truncate font-semibold">{me.user.name}</div>
              <div className="truncate text-[14px] text-soft">{me.user.email}</div>
              <div className="mt-1 flex items-center gap-2 text-[13px] text-soft">
                {me.user.roleLabel}
                {me.user.mfa && <span className="inline-flex items-center gap-1 text-win"><ShieldCheck size={13} aria-hidden /> Two-step on</span>}
              </div>
            </div>
          </div>
          <div className="p-2">
            {items.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} onClick={() => setOpen(false)} className="flex min-h-[44px] items-center gap-3 rounded px-3 text-[15px] hover:bg-sunk"><Icon size={18} className="text-mute" aria-hidden /> {label}</Link>
            ))}
            <button type="button" onClick={signOut} className="flex min-h-[44px] w-full items-center gap-3 rounded px-3 text-[15px] hover:bg-sunk"><LogOut size={18} className="text-mute" aria-hidden /> Sign out</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** How many pairs wait for a reviewer. */
function useWaiting() {
  const [n, setN] = useState(0);
  const path = usePathname();
  useEffect(() => { api.reviewCount().then(setN).catch(() => {}); }, [path]);
  return n;
}

function Sections({ look }: { look: 'rail' | 'bar' | 'tabs' }) {
  const me = useMe();
  const path = usePathname();
  const waiting = useWaiting();
  const shown = SECTIONS.filter((s) => !s.need || canDo(me, s.need));
  return (
    <>
      {shown.map(({ href, label, icon: Icon }) => {
        const on = here(path, href);
        const count = href === '/review' && waiting > 0 ? waiting : 0;
        const badge = count ? <span className="num inline-block min-w-[20px] flex-none rounded-full bg-warn-bg px-1.5 text-center text-[12px] font-bold leading-[18px] text-warn"><span className="sr">, </span>{count}<span className="sr"> waiting</span></span> : null;
        if (look === 'bar') {
          return <Link key={href} href={href} aria-current={on ? 'page' : undefined} className={`flex min-h-[44px] items-center gap-2 rounded-full px-4 text-[15px] font-semibold ${on ? 'bg-act text-on-act' : 'text-soft hover:text-ink'}`}>{label}{badge}</Link>;
        }
        if (look === 'tabs') {
          return (
            <Link key={href} href={href} aria-current={on ? 'page' : undefined} className={`relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[13px] font-semibold ${on ? 'text-ink' : 'text-mute'}`}>
              {on && <span aria-hidden className="absolute inset-x-5 top-0 h-[3px] rounded-b-full bg-act" />}
              <Icon size={21} aria-hidden /> {label}
              {badge && <span className="absolute left-1/2 top-1 ml-2.5">{badge}</span>}
            </Link>
          );
        }
        return (
          <Link key={href} href={href} aria-current={on ? 'page' : undefined}
            className={`relative flex flex-col items-center gap-1 rounded-lg px-1 py-2.5 text-[13px] font-semibold transition-colors 2xl:flex-row 2xl:gap-3 2xl:px-4 2xl:text-[15px] ${on ? 'bg-act text-on-act' : 'text-soft hover:bg-sunk hover:text-ink'}`}>
            <Icon size={20} aria-hidden /> {label}
            {badge && <span className="absolute right-1.5 top-1.5 2xl:static 2xl:ml-auto">{badge}</span>}
          </Link>
        );
      })}
    </>
  );
}

export function Shell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="lg:pl-[104px] 2xl:pl-[232px]">
      <a href="#main" className="btn btn-main sr focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50">Skip to content</a>

      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[104px] flex-col border-r border-line bg-surface px-2.5 py-5 lg:flex 2xl:w-[232px] 2xl:px-4">
        <Link href="/" aria-label="PriceLens, catalogue" className="mx-auto mb-7 rounded 2xl:mx-2"><span className="2xl:hidden"><Logo compact /></span><span className="hidden 2xl:block"><Logo /></span></Link>
        <nav aria-label="Sections" className="grid gap-1.5"><Sections look="rail" /></nav>
        <div className="mt-auto flex flex-col items-center gap-2 2xl:flex-row 2xl:justify-between 2xl:px-1"><ThemeToggle /><UserMenu up /></div>
      </aside>

      <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-ground px-4 py-2 md:px-6 lg:hidden" style={{ paddingTop: 'max(8px, env(safe-area-inset-top))' }}>
        <Link href="/" aria-label="PriceLens, catalogue" className="rounded"><span className="md:hidden"><Logo /></span><span className="hidden md:block"><Logo compact /></span></Link>
        <nav aria-label="Sections" className="hidden items-center gap-1 md:flex"><Sections look="bar" /></nav>
        <div className="flex items-center gap-1"><ThemeToggle /><UserMenu /></div>
      </header>

      <main id="main" className={`mx-auto px-4 pb-28 pt-4 md:px-6 md:pb-16 md:pt-6 lg:px-9 lg:pt-8 ${wide ? 'max-w-[2000px]' : 'max-w-[1180px]'}`}>{children}</main>

      <nav aria-label="Sections" className="no-print fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface md:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}><Sections look="tabs" /></nav>
    </div>
  );
}

export function PageHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 md:mb-8">
      <div className="min-w-0">
        <h1 className="display title-1">{title}</h1>
        {children && <p className="mt-2 max-w-[68ch] text-pretty text-soft">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Shown in place of a page this role cannot open. */
export function NoAccess() {
  const me = useMe();
  return (
    <div className="card mx-auto mt-10 max-w-lg px-6 py-14 text-center">
      <span className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full bg-sunk text-soft"><ShieldCheck size={26} aria-hidden /></span>
      <h1 className="title-2">You don&apos;t have access to this page</h1>
      <p className="mt-2 text-soft">Your role, {me?.user.roleLabel}, does not include it. Ask an admin if you need it.</p>
      <Link href="/" className="btn btn-main mt-6">Go to the catalogue</Link>
    </div>
  );
}

/** Account, users and audit: the same frame with its own row of pages. */
export function SettingsShell({ title, subtitle, actions, children, need }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode; need?: string }) {
  const me = useMe();
  const path = usePathname();
  const denied = Boolean(need && me && !canDo(me, need));
  const pages = [
    { href: '/account', label: 'Account', show: true },
    { href: '/admin/users', label: 'Users and access', show: canDo(me, 'users:manage') },
    { href: '/admin/audit', label: 'Audit log', show: canDo(me, 'audit:read') },
  ].filter((t) => t.show);
  return (
    <Shell>
      {pages.length > 1 && (
        <nav aria-label="Settings" className="scroll-x -mx-4 mb-7 flex gap-1 border-b border-line px-4 md:mx-0 md:px-0">
          {pages.map((t) => <Link key={t.href} href={t.href} aria-current={path === t.href ? 'page' : undefined} className={`-mb-px flex min-h-[48px] items-center whitespace-nowrap border-b-2 px-3 text-[15px] font-semibold ${path === t.href ? 'border-act text-ink' : 'border-transparent text-soft hover:text-ink'}`}>{t.label}</Link>)}
        </nav>
      )}
      {denied ? (
        <NoAccess />
      ) : (
        <>
          <PageHead title={title} actions={actions}>{subtitle}</PageHead>
          {children}
        </>
      )}
    </Shell>
  );
}

export function when(iso: string | null) {
  if (!iso) return 'Never';
  const d = Date.now() - Date.parse(iso);
  if (d < 60_000) return 'Just now';
  if (d < 3600_000) return `${Math.round(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.round(d / 3600_000)} h ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
/** The same, inside a sentence. */
export const whenIn = (iso: string | null) => { const t = when(iso); return /^(Never|Just)/.test(t) ? t.toLowerCase() : t; };
export function device(ua: string | null) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
