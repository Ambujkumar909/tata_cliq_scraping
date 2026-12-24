'use client';
import { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';

/**
 * Light or dark. Light is the default; the choice is kept in this browser and
 * applied before first paint by the script in the root layout.
 *
 * Before sign-in (`before`) the pages are plum for everyone, and ivory only for
 * someone who has chosen light, which is what .light records.
 *
 * Paper is always light, so .dark is lifted while printing and put back after.
 * Folded tables marked .print-open are opened for it too.
 */
const isDark = (before: boolean) => { const c = document.documentElement.classList; return before ? !c.contains('light') : c.contains('dark'); };

export function ThemeToggle({ before = false }: { before?: boolean }) {
  // null until mounted: the server cannot know which theme the script applied.
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    setDark(isDark(before));
    let was = false;
    const lift = () => {
      was = root.classList.contains('dark'); root.classList.remove('dark');
      document.querySelectorAll<HTMLDetailsElement>('details.print-open').forEach((d) => { d.open = true; });
    };
    const drop = () => { if (was) root.classList.add('dark'); };
    window.addEventListener('beforeprint', lift);
    window.addEventListener('afterprint', drop);
    return () => { window.removeEventListener('beforeprint', lift); window.removeEventListener('afterprint', drop); };
  }, [before]);

  const toggle = () => {
    const next = !isDark(before), c = document.documentElement.classList;
    c.toggle('dark', next); c.toggle('light', !next);
    try { localStorage.setItem('pl-theme', next ? 'dark' : 'light'); } catch { /* storage is off in private windows */ }
    setDark(next);
  };

  return (
    <button type="button" onClick={toggle} className="btn btn-bare btn-icon no-print" aria-label={dark ? 'Use the light theme' : 'Use the dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>
      {dark ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  );
}
