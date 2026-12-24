'use client';
/**
 * Every Ajio size chart: the ones still missing, the ones held and where each
 * came from. Review brings up the missing ones by itself; this is the overview.
 */
import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Ruler, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import type { MissingChart, MissingCharts, SavedChart } from '@/lib/types';
import { chartFor, errorFrom } from '@/lib/messages';
import { canDo, useMe } from '@/lib/me';
import { ChartWorkbench } from '@/components/ChartWorkbench';
import { PageHead, Shell, whenIn } from '@/components/Shell';
import { Empty, Notice, Photo, Segments, Window } from '@/components/ui';

type Tab = 'missing' | 'saved' | 'conflicts';
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

function useLarge() {
  const [large, setLarge] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1080px)');
    const on = () => setLarge(m.matches);
    on(); m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return large;
}

function Saved({ c, canEdit, onRemove }: { c: SavedChart; canEdit: boolean; onRemove: (c: SavedChart) => void }) {
  const [sure, setSure] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 md:px-6">
      <div className="min-w-[220px] flex-1">
        <p className="font-semibold">{c.brand}<span className="font-normal text-soft">, {chartFor(c).toLowerCase()}</span></p>
        <p className="num mt-0.5 text-[14px] text-soft">Sizes {c.sizes.join(', ')}</p>
        <p className="mt-0.5 text-[14px] text-mute">{c.via === 'brand_file' ? 'From the brand’s file' : 'Copied from Ajio'}{c.addedBy ? `, added by ${c.addedBy}` : ''}, {whenIn(c.at)}</p>
      </div>
      {c.conflict && <span className="chip tone-warn">Disagrees with another chart</span>}
      <a href={c.url} target="_blank" rel="noreferrer" className="btn btn-bare">See on Ajio<ExternalLink size={15} aria-hidden /></a>
      {canEdit && (sure
        ? <span className="flex gap-2"><button type="button" onClick={() => onRemove(c)} className="btn btn-danger">Remove the chart</button><button type="button" onClick={() => setSure(false)} className="btn btn-bare">Keep it</button></span>
        : <button type="button" onClick={() => setSure(true)} className="btn btn-bare btn-icon" aria-label={`Remove the ${c.brand} chart`}><Trash2 size={18} /></button>)}
    </li>
  );
}

export default function SizeChartsPage() {
  const me = useMe();
  const large = useLarge();
  const canAdd = canDo(me, 'catalog:compare');
  const [data, setData] = useState<MissingCharts | null>(null);
  const [saved, setSaved] = useState<SavedChart[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('missing');
  const [picked, setPicked] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [m, s] = await Promise.all([api.missingCharts(), api.savedCharts()]); setData(m); setSaved(s.items); setError(null);
    } catch (e) { setError(errorFrom(e, 'The size charts could not be loaded. Please try again.')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const items = data?.items ?? [];
  // On a large screen the first chart is ready to work on without a press.
  const target: MissingChart | null = other ? null : items.find((i) => i.key === picked) ?? (large ? items[0] ?? null : null);
  const working = canAdd && (other || Boolean(target));

  const onSaved = async (completed: number, conflict: boolean, key: string | null) => {
    const at = items.findIndex((i) => i.key === key), next = items[at + 1] ?? items[at - 1] ?? null;
    setDone(conflict ? 'Saved, but it disagrees with another chart for the same kind of product. Settle it under Disagreements.' : completed ? `Saved. ${plural(completed, 'product')} now ${completed === 1 ? 'has' : 'have'} this Ajio chart.` : 'Saved. It will be used as soon as a matching product is compared.');
    setOther(false); setPicked(key ? next?.key ?? null : null);
    await load();
  };
  const remove = async (c: SavedChart) => {
    try { await api.removeChart(c.id); setDone(`Removed the ${c.brand} chart.`); } catch (e) { setError(errorFrom(e)); }
    await load();
  };

  const bench = working ? <ChartWorkbench target={target} onSaved={onSaved} /> : null;
  const conflicts = data?.conflicts ?? [];
  const total = (data?.total ?? 0) + (saved?.length ?? 0);
  return (
    <Shell wide>
      <PageHead title="Size charts" actions={canAdd && <button type="button" onClick={() => { setOther(true); setTab('missing'); }} className="btn btn-line">Add for another product</button>}>
        Charts are read automatically where the shop or the brand provides them. Those listed here could not be, so they can be added from the product page.
      </PageHead>

      {error && <Notice>{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      {!data && !error && <div className="skeleton h-[380px] rounded-xl" />}

      {data && saved && (
        <>
          <section className="stage rounded-xl p-5 md:p-8" aria-label="Progress">
            <h2 className="display title-1">{data.total ? <><span className="num">{plural(data.total, 'chart')}</span> {data.total === 1 ? 'completes' : 'complete'} {plural(data.products, 'product')}</> : 'Every matched product has its Ajio chart'}</h2>
            <div className="mt-6 h-3 overflow-hidden rounded-full bg-line" role="img" aria-label={`${saved.length} of ${total} charts added`}><span className="block h-full rounded-full bg-win" style={{ width: `${total ? (saved.length / total) * 100 : 100}%` }} /></div>
            <p className="num mt-3 text-[15px] text-soft">{saved.length} added, {data.total} to go. One chart serves every product of the same brand, category and fit.</p>
          </section>

          <div className="scroll-x -mx-4 my-6 px-4 md:mx-0 md:px-0">
            <Segments label="Show" value={tab} onChange={(t) => { setTab(t); setOther(false); }} options={[
              { value: 'missing', label: <>To add<span className="num opacity-70">{data.total}</span></> },
              { value: 'saved', label: <>Added<span className="num opacity-70">{saved.length}</span></> },
              { value: 'conflicts', label: <>Disagreements<span className="num opacity-70">{conflicts.length}</span></> },
            ]} />
          </div>

          {tab === 'missing' && (items.length || other ? (
            <div className="grid items-start gap-6 lg:grid-cols-[minmax(320px,.85fr)_minmax(0,1.15fr)] xl:gap-8">
              <ul className="card divide-y divide-line overflow-hidden">
                {items.map((i, n) => {
                  const on = target?.key === i.key && (large || picked === i.key);
                  const row = (
                    <>
                      <span aria-hidden className="num w-6 flex-none text-center text-[15px] text-mute">{n + 1}</span>
                      <Photo src={i.example.image} className="h-[72px] w-[58px] flex-none rounded" />
                      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{i.brand}</span><span className="block truncate text-[14px] text-soft">{chartFor(i)}</span></span>
                      <span className="flex-none text-right"><span className="price block text-[20px]">{i.products}</span><span className="block text-[13px] text-mute">{i.products === 1 ? 'product' : 'products'}</span></span>
                    </>
                  );
                  return <li key={i.key}>{canAdd
                    ? <button type="button" aria-pressed={on} onClick={() => { setOther(false); setPicked(i.key); setDone(null); }} className={`flex w-full items-center gap-3.5 px-3 py-3 text-left transition-colors md:px-4 ${on ? 'bg-sunk shadow-[inset_3px_0_0_var(--act)]' : 'hover:bg-sunk'}`}>{row}</button>
                    : <a href={i.example.url} target="_blank" rel="noreferrer" className="flex items-center gap-3.5 px-3 py-3 hover:bg-sunk md:px-4">{row}</a>}</li>;
                })}
                {!items.length && <li className="flex items-center gap-2 p-5 text-soft"><Check size={18} className="text-win" aria-hidden />Nothing is waiting.</li>}
              </ul>
              {large ? (
                <section className="card sticky top-8 p-7 xl:p-9" aria-label="Add a chart">
                  {bench ?? <p className="text-soft">Your role can see which charts are missing. An analyst or admin can add them.</p>}
                </section>
              ) : bench && <Window title="Add a size chart" onClose={() => { setPicked(null); setOther(false); }} side><div className="px-5 pb-8 md:px-7">{bench}</div></Window>}
            </div>
          ) : (
            <Empty icon={<Ruler size={26} aria-hidden />} title="Nothing to add">Every product matched on Ajio has its size chart. New ones appear here as products are compared.</Empty>
          ))}

          {tab === 'saved' && (saved.length
            ? <ul className="card divide-y divide-line">{saved.map((c) => <Saved key={c.id} c={c} canEdit={canAdd} onRemove={remove} />)}</ul>
            : <Empty icon={<Ruler size={26} aria-hidden />} title="No charts added yet">Charts you add from Ajio pages are kept here, each with its source.</Empty>)}

          {tab === 'conflicts' && (conflicts.length ? (
            <div className="grid gap-5">{conflicts.map((g) => (
              <section key={g.key} className="card overflow-hidden">
                <div className="border-b border-line px-4 py-4 md:px-6"><h3 className="text-[17px]">{g.brand}, {chartFor(g).toLowerCase()}</h3><p className="mt-1 text-[15px] text-soft">These charts give different numbers. Until one is removed, each is used only for the product it came from.</p></div>
                <ul className="divide-y divide-line">{g.charts.map((c) => <Saved key={c.id} c={{ ...c, conflict: false }} canEdit={canAdd} onRemove={remove} />)}</ul>
              </section>
            ))}</div>
          ) : <Empty icon={<Check size={26} aria-hidden />} title="No disagreements">When two charts for the same kind of product give different numbers, they are listed here to settle.</Empty>)}
        </>
      )}
    </Shell>
  );
}
