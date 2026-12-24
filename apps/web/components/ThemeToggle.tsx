'use client';
import { useEffect, useState } from 'react';
import { Sun, Moon } from 'lucide-react';

/**
 * Light or dark. Light is the default; the choice is kept in this browser and
 * applied before first paint by the script in the root layout.
 *
 * Paper is always light, so .dark is lifted while printing and put back after.
 * Folded tables marked .print-open are opened for it too.
 */
export function ThemeToggle() {
  // null until mounted: the server cannot know which theme the script applied.
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    setDark(root.classList.contains('dark'));
    let was = false;
    const before = () => {
      was = root.classList.contains('dark'); root.classList.remove('dark');
      document.querySelectorAll<HTMLDetailsElement>('details.print-open').forEach((d) => { d.open = true; });
    };
    const after = () => { if (was) root.classList.add('dark'); };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, []);

  const toggle = () => {
    const next = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', next);
    try { localStorage.setItem('pl-theme', next ? 'dark' : 'light'); } catch { /* storage is off in private windows */ }
    setDark(next);
  };

  return (
    <button type="button" onClick={toggle} className="btn btn-bare btn-icon no-print" aria-label={dark ? 'Use the light theme' : 'Use the dark theme'} title={dark ? 'Light theme' : 'Dark theme'}>
      {dark ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  );
}
