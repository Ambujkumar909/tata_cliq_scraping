'use client';
/**
 * The filters: beside the list on a laptop, in a sheet under the thumb on a
 * phone. Every option says how many products it leads to, and an option that
 * leads nowhere is not offered.
 */
import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import type { BrowseOption, BrowsePage } from '@/lib/types';
import { optionLabel, rangeText, SECTIONS, setRange, toggle, type GroupInfo, type Look, type RangeName } from '@/lib/browse';
import { inr } from '@/lib/format';

const SHORT = 6;
const n = (x: number) => x.toLocaleString('en-IN');

/** Colour families as they look. The name is always beside it. */
const SWATCH: Record<string, string> = {
  black: '#17131a', white: '#ffffff', blue: '#2f62b8', red: '#c22d2d', green: '#3f7d4e', yellow: '#e7c13a', grey: '#8d8c92', brown: '#7a5138', pink: '#e79ab8', purple: '#74509b',
  maroon: '#6d1f33', beige: '#dcc9a8', orange: '#dd7a2c', multi: 'conic-gradient(#c22d2d, #e7c13a, #3f7d4e, #2f62b8, #74509b, #c22d2d)',
};
const DOT: Record<string, string> = { undercut: 'var(--lose)', parity: 'var(--edge)', winning: 'var(--win)' };

function Group({ label, chosen, start, children }: { label: string; chosen: number; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(Boolean(start || chosen));
  return (
    <div className="border-t border-line first:border-0">
      <h4>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[48px] w-full items-center gap-2 rounded px-2 text-left text-[15px] font-semibold">
          {label}{chosen > 0 && <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-act px-1.5 text-[12px] font-bold text-on-act">{chosen}<span className="sr"> chosen</span></span>}
          <ChevronDown size={17} aria-hidden className={`ml-auto flex-none text-mute transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </h4>
      {open && <div className="pb-3">{children}</div>}
    </div>
  );
}

function Options({ group, options, onPick }: { group: GroupInfo; options: BrowseOption[]; onPick: (v: string) => void }) {
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const named = options.map((o) => ({ ...o, text: optionLabel(group.key, o) }));
  const found = q ? named.filter((o) => o.text.toLowerCase().includes(q.trim().toLowerCase())) : named;
  if (group.look) {
    return (
      <div className="flex flex-wrap gap-1.5 px-2 pt-0.5">
        {found.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.selected} onClick={() => onPick(o.value)} aria-label={`${o.text}, ${n(o.count)}`} className={`btn btn-sm !px-3 ${o.selected ? 'btn-main' : 'btn-line'}`}>
            {group.look === 'swatches' && SWATCH[o.value] && <span aria-hidden className="-ml-1 h-[18px] w-[18px] rounded-full ring-1 ring-edge" style={{ background: SWATCH[o.value] }} />}
            {o.text}<span className="num text-[13px] font-normal opacity-75">{n(o.count)}</span>
          </button>
        ))}
      </div>
    );
  }
  // What is ticked stays in sight even when it is not among the first few.
  const shown = all || q ? found : found.filter((o, i) => i < SHORT || o.selected);
  return (
    <>
      {group.search && options.length > 10 && <label className="field field-row mx-2 mb-1.5 !min-h-[42px] !w-auto !px-3 text-[15px]"><Search size={16} className="flex-none text-mute" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label={group.search} placeholder={group.search} /></label>}
      <div className={all || q ? 'max-h-[340px] overflow-y-auto' : ''}>
        {shown.map((o) => (
          <button key={o.value} type="button" aria-pressed={o.selected} onClick={() => onPick(o.value)} className="option">
            <span className="tick" aria-hidden>{o.selected && <Check size={14} strokeWidth={3} />}</span>
            {group.key === 'position' && DOT[o.value] && <span aria-hidden className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: DOT[o.value] }} />}
            <span className="min-w-0 flex-1 truncate">{o.text}</span><span className="num text-[14px] font-normal text-mute">{n(o.count)}</span>
          </button>
        ))}
        {!shown.length && <p className="px-2 py-2 text-[14px] text-mute">Nothing by that name.</p>}
      </div>
      {!q && found.length > shown.length && <button type="button" onClick={() => setAll(true)} className="btn btn-sm btn-bare ml-0.5">Show all {n(found.length)}</button>}
    </>
  );
}

type Preset = [RangeName, number | null, number | null];
const PRESETS: Record<'gap' | 'price' | 'discount', Preset[]> = {
  gap: [['gap', 100, null], ['gap', 250, null], ['gap', 500, null], ['gapPercent', 10, null], ['gapPercent', 20, null], ['gapPercent', 30, null]],
  price: [['price', null, 999], ['price', 1000, 2499], ['price', 2500, 4999], ['price', 5000, null]],
  discount: [['discount', 20, null], ['discount', 40, null], ['discount', 60, null]],
};
const presetLabel = ([name, lo, hi]: Preset) => (hi == null ? `${name === 'price' || name === 'gap' ? inr(lo!) : `${lo}%`} +` : lo == null ? `Under ${inr(hi + 1)}` : `${inr(lo)} to ${inr(hi)}`);

/** One tap for the usual limits, two boxes for any other. */
function Range({ name, look, ranges, onLook }: { name: 'gap' | 'price' | 'discount'; look: Look; ranges: BrowsePage['ranges']; onLook: (l: Look) => void }) {
  const now = look.ranges[name] ?? [null, null], has = ranges[name];
  const [text, setText] = useState<[string, string] | null>(null);
  const shown = text ?? [now[0] == null ? '' : String(now[0]), now[1] == null ? '' : String(now[1])];
  const save = () => {
    if (!text) return;
    const [a, b] = text.map((t) => (t.trim() === '' || !Number.isFinite(Number(t)) ? null : Number(t)));
    setText(null);
    if (a !== now[0] || b !== now[1]) onLook(a != null && b != null && a > b ? setRange(look, name, b, a) : setRange(look, name, a, b));
  };
  const on = ([r, lo, hi]: Preset) => { const v = look.ranges[r]; return Boolean(v && v[0] === lo && v[1] === hi); };
  // A limit above the highest value there is would lead nowhere.
  const useful = PRESETS[name].filter((p) => on(p) || (ranges[p[0]]?.max != null && (p[1] == null || p[1] <= ranges[p[0]].max!) && (p[2] == null || p[2] >= ranges[p[0]].min!)));
  const box = (i: 0 | 1, label: string, hint: number | null | undefined) => (
    <span className="field field-row !min-h-[42px] !gap-1 !px-3 text-[15px]"><span aria-hidden className="text-mute">{name === 'discount' ? '%' : '₹'}</span>
      <input inputMode="numeric" value={shown[i]} placeholder={hint == null ? label : String(Math.max(0, Math.round(hint)))} aria-label={`${label}, ${name === 'gap' ? 'price gap' : name === 'price' ? 'Tata CLiQ price' : 'discount'}`}
        onChange={(e) => setText(i ? [shown[0], e.target.value.replace(/[^\d-]/g, '')] : [e.target.value.replace(/[^\d-]/g, ''), shown[1]])} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
    </span>
  );
  return (
    <div className="px-2">
      <div className="flex flex-wrap gap-1.5">
        {useful.map((p) => (
          <button key={p.join()} type="button" aria-pressed={on(p)} aria-label={rangeText(p[0], [p[1], p[2]])} onClick={() => onLook(on(p) ? setRange(look, p[0], null, null) : setRange(p[0] === name ? look : setRange(look, name, null, null), p[0], p[1], p[2]))}
            className={`num btn btn-sm !px-3 ${on(p) ? 'btn-main' : 'btn-line'}`}>{presetLabel(p)}</button>
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-2">{box(0, 'From', has?.min)}<span className="text-[14px] text-mute">to</span>{box(1, 'To', has?.max)}</div>
    </div>
  );
}

export function FilterPanel({ look, page, onLook }: { look: Look; page: Omit<BrowsePage, 'items'>; onLook: (l: Look) => void }) {
  const pick = (g: string) => (v: string) => onLook(toggle(look, g, v));
  return (
    <>
      {SECTIONS.map((s) => {
        const groups = s.groups.map((g) => {
          if ('range' in g) {
            const names: RangeName[] = g.range === 'gap' ? ['gap', 'gapPercent'] : [g.range], r = page.ranges[g.range], chosen = names.filter((x) => look.ranges[x]).length;
            if (!chosen && (r?.max == null || r.max === r.min)) return null;
            return <Group key={g.range} label={g.label} chosen={chosen} start={g.open}><Range name={g.range as 'gap'} look={look} ranges={page.ranges} onLook={onLook} /></Group>;
          }
          const options = (page.facets[g.key] ?? []).map((o) => ({ ...o, selected: (look.picks[g.key] ?? []).includes(o.value) })).filter((o) => o.count > 0 || o.selected);
          const chosen = options.filter((o) => o.selected).length;
          // One option is no choice. Type means little until a category narrows it.
          if (!chosen && options.length < 2) return null;
          if (g.key === 'subCategory' && !chosen && !look.picks.category) return null;
          return <Group key={g.key} label={g.label} chosen={chosen} start={g.open || g.key === 'subCategory'}><Options group={g} options={options} onPick={pick(g.key)} /></Group>;
        }).filter(Boolean);
        return groups.length ? <section key={s.title} className="mb-5"><h2 className="px-2 pb-1 text-[13px] font-semibold text-mute">{s.title}</h2>{groups}</section> : null;
      })}
    </>
  );
}
