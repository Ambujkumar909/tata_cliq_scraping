'use client';
/**
 * One box for finding anything. Words search as they are typed, and the
 * filters they name are offered beneath, so "blue" or "jeans" becomes a filter
 * in one press. A Tata CLiQ link, or a product number, opens that product's
 * comparison even when it is outside the catalogue.
 */
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Plus, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { EVERYTHING, GROUPS, optionLabel, toggle, type Look } from '@/lib/browse';
import { errorFrom } from '@/lib/messages';
import type { BrowsePage } from '@/lib/types';
import { Busy, Notice } from './ui';

const isLink = (s: string) => /tatacliq\.|^https?:|^(p-)?mp\d{6,}$/i.test(s.trim());
const GROUP_NAMES = GROUPS.filter((g) => !['myntra', 'ajio', 'flag', 'proof'].includes(g.key));

export function Finder({ look, facets, onLook, canCompare }: { look: Look; facets?: BrowsePage['facets']; onLook: (l: Look, how?: 'step' | 'typing') => void; canCompare: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(look.q);
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const asked = useRef(look.q);
  // The counts of the last list that no words narrowed: what a filter alone would give.
  const plain = useRef(facets);
  if (!look.q && facets) plain.current = facets;
  // Cleared or changed elsewhere (a chip, a view, Back): the box follows.
  useEffect(() => { if (look.q !== asked.current) { asked.current = look.q; setText(look.q); } }, [look.q]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const link = isLink(text), words = text.trim().toLowerCase();
  const ideas = open && !link && words.length > 1 ? GROUP_NAMES.flatMap((g) => (plain.current?.[g.key] ?? [])
    .filter((o) => o.count > 0 && !look.picks[g.key]?.includes(o.value) && ` ${optionLabel(g.key, o).toLowerCase().replace(/[-/]/g, ' ')}`.includes(` ${words}`))
    .map((o) => ({ key: `${g.key}=${o.value}`, group: g.key, value: o.value, label: optionLabel(g.key, o), of: g.label, count: o.count }))).slice(0, 6) : [];

  const ask = (q: string, how: 'step' | 'typing') => { clearTimeout(timer.current); asked.current = q; onLook({ ...look, q }, how); };
  const type = (v: string) => {
    setText(v); setError(null); setOpen(true); setOn(-1);
    clearTimeout(timer.current);
    const q = isLink(v) ? '' : v.trim();
    if (q !== look.q) timer.current = setTimeout(() => ask(q, 'typing'), 200);
  };
  const choose = (i: number) => {
    const o = ideas[i];
    clearTimeout(timer.current); setText(''); setOpen(false); setOn(-1); asked.current = '';
    onLook(toggle(look.scope === 'all' ? EVERYTHING : { ...look, q: '' }, o.group, o.value));
  };
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (ideas[on]) { choose(on); return; }
    setOpen(false);
    if (!link) { ask(text.trim(), 'typing'); document.getElementById('products')?.scrollIntoView({ block: 'start' }); return; }
    if (!canCompare) { setError('Your role can read comparisons but not start new ones. Ask an admin if you need to compare links.'); return; }
    setBusy(true); setError(null);
    try { router.push(`/report/${(await api.resolve(text.trim())).id}`); } catch (err) { setError(errorFrom(err)); setBusy(false); }
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && open) { setOpen(false); setOn(-1); e.preventDefault(); }
    if (!ideas.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    setOn((i) => (e.key === 'ArrowDown' ? (i + 1) % ideas.length : i <= 0 ? ideas.length - 1 : i - 1));
  };

  return (
    <form onSubmit={submit} role="search" className="relative z-20 min-w-0 flex-1" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <div className="field field-row !min-h-[56px] !rounded-full !gap-2 !pl-4 !pr-1.5 md:!pl-5">
        <Search size={21} className="flex-none text-mute" aria-hidden />
        <input id="search" type="text" inputMode="search" enterKeyHint={link ? 'go' : 'search'} value={text} onChange={(e) => type(e.target.value)} onFocus={() => setOpen(true)} onKeyDown={key} spellCheck={false} autoComplete="off"
          role="combobox" aria-expanded={ideas.length > 0} aria-controls="search-ideas" aria-autocomplete="list" aria-activedescendant={ideas[on] ? `idea-${on}` : undefined}
          aria-label={canCompare ? 'Search products and filters, or paste a Tata CLiQ link' : 'Search products and filters'}
          placeholder={canCompare ? 'Search, or paste a link' : 'Search products and filters'} />
        {text && !busy && <button type="button" onClick={() => { setText(''); setError(null); ask('', 'typing'); }} aria-label="Clear the search" className="btn btn-bare btn-icon"><X size={19} /></button>}
        {(link || busy) && <button type="submit" disabled={busy} className="btn btn-main">{busy ? <Busy /> : null}<span className="hidden sm:inline">{busy ? 'Finding the product' : 'Compare'}</span>{!busy && <ArrowRight size={18} aria-hidden />}</button>}
      </div>
      {ideas.length > 0 && (
        <ul id="search-ideas" role="listbox" aria-label="Filters by that name" className="card absolute inset-x-0 top-[62px] z-30 overflow-hidden p-1.5 shadow-float md:max-w-[560px]">
          {ideas.map((o, i) => (
            <li key={o.key} id={`idea-${i}`} role="option" aria-selected={on === i} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(i)}
              className={`flex min-h-[46px] cursor-pointer items-center gap-3 rounded px-3 text-[15px] ${on === i ? 'bg-sunk' : 'hover:bg-sunk'}`}>
              <Plus size={16} className="flex-none text-mute" aria-hidden /><span className="min-w-0 truncate"><b className="font-semibold">{o.label}</b> <span className="text-soft">in {o.of.toLowerCase()}</span></span><span className="num ml-auto text-[14px] text-mute">{o.count.toLocaleString('en-IN')}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <Notice className="mt-3">{error}</Notice>}
    </form>
  );
}
