'use client';
import { useEffect, useRef, useState } from 'react';
import { Keyboard } from 'lucide-react';
import type { BrowsePage } from '@/lib/types';
import { EVERYTHING, type Look } from '@/lib/browse';
import { Window } from '@/components/ui';
import { viewLook, viewsShown } from './Views';

const KEYS: [string, string][] = [['/', 'Search products and filters'], ['F', 'Go to the filters'], ['1 to 9', 'Open a view, from left to right'], ['C', 'Clear every filter'], ['?', 'Show this list']];

/** The list from the keyboard. Nothing fires while typing or while a window is open. */
export function Shortcuts({ look, page, onLook, onFilters }: { look: Look; page: Omit<BrowsePage, 'items'> | null; onLook: (l: Look) => void; onFilters: () => void }) {
  const [help, setHelp] = useState(false);
  const act = useRef<(key: string) => boolean>(() => false);
  act.current = (key) => {
    if (key === '/') document.getElementById('search')?.focus();
    else if (key === 'f') onFilters();
    else if (key === 'c') onLook(EVERYTHING);
    else if (key === '?') setHelp(true);
    else if (/^[1-9]$/.test(key) && page) {
      if (key === '1') onLook(EVERYTHING);
      else { const v = viewsShown(page, look)[Number(key) - 2]; if (!v) return false; onLook(viewLook(v)); }
    } else return false;
    return true;
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement).closest?.('input, textarea, select, dialog') || document.querySelector('dialog[open]')) return;
      if (act.current(e.key.toLowerCase())) e.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
  return (
    <>
      <button type="button" onClick={() => setHelp(true)} className="btn btn-sm btn-bare mt-10 hidden lg:inline-flex"><Keyboard size={17} aria-hidden />Keyboard shortcuts</button>
      {help && (
        <Window title="Keyboard shortcuts" onClose={() => setHelp(false)} width={460}>
          <dl className="px-5 pb-7 md:px-7">{KEYS.map(([k, what]) => <div key={k} className="flex items-center justify-between gap-6 border-t border-line py-3 first:border-0"><dt className="order-2"><kbd className="num rounded bg-sunk px-2.5 py-1 text-[14px] font-semibold ring-1 ring-line">{k}</kbd></dt><dd>{what}</dd></div>)}</dl>
        </Window>
      )}
    </>
  );
}
