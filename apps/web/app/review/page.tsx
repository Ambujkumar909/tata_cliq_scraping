'use client';
/**
 * The one place a person is needed. Everything that could not be decided
 * automatically waits here, one thing at a time: doubtful matches first, since
 * they hold back prices, then sources that disagree, then size charts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, SkipForward, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import type { MissingChart, ReviewEntry, ReviewItem, ReviewQueue } from '@/lib/types';
import { errorFrom } from '@/lib/messages';
import { canDo, useMe } from '@/lib/me';
import { ChartWorkbench } from '@/components/ChartWorkbench';
import { MatchTask } from '@/components/review/MatchTask';
import { ChoiceTask } from '@/components/review/ChoiceTask';
import { PageHead, Shell } from '@/components/Shell';
import { Empty, Notice } from '@/components/ui';

type Task = { kind: 'match'; key: string; item: ReviewItem } | { kind: 'conflict' | 'chart'; key: string; item: ReviewEntry };
type Kind = Task['kind'];
type Verdict = 'same' | 'different';
const KINDS: { kind: Kind; label: string }[] = [{ kind: 'match', label: 'Matches' }, { kind: 'conflict', label: 'Sources' }, { kind: 'chart', label: 'Size charts' }];
/** A chart nobody could find, in the shape the workbench takes. */
const asMissing = (i: ReviewEntry): MissingChart => ({ key: i.id.slice(6), brand: null, gender: null, category: null, fit: null, ...i.group, products: i.products ?? 1, example: { cliqId: i.product?.cliqId ?? '', title: i.other?.title ?? null, url: i.other?.url ?? '', image: i.other?.image ?? null } });
/** Answered from a list, unlike a missing chart, which is pasted in. */
const asks = (t: Task) => t.kind === 'conflict' || (t.kind === 'chart' && t.item.issue === 'charts_disagree');
/** How long an answer can be taken back before it is sent. */
const UNDO_MS = 6000;

export default function ReviewPage() {
  const me = useMe();
  const canDecide = canDo(me, 'review:decide'), canAddCharts = canDo(me, 'catalog:compare');
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [learned, setLearned] = useState<ReviewQueue['thresholds'] | null>(null);
  const [only, setOnly] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [held, setHeld] = useState<{ task: Task; answer: string } | null>(null);
  const waiting = useRef<typeof held>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    try {
      // Matches are the heart of the queue; the other two never keep them waiting or hide them.
      const [m, s, c] = await Promise.all([api.review(), api.reviewItems('conflict').catch(() => null), api.reviewItems('chart').catch(() => null)]);
      setLearned(m.thresholds);
      setTasks([
        ...m.items.map((item): Task => ({ kind: 'match', key: `m-${item.cliqId}-${item.platform}`, item })),
        ...(s?.items ?? []).map((item): Task => ({ kind: 'conflict', key: item.id, item })),
        ...(c?.items ?? []).map((item): Task => ({ kind: 'chart', key: item.id, item })),
      ]);
      setError(null);
    } catch (e) { setError(errorFrom(e, 'The list could not be loaded. Please try again.')); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const send = useCallback(async () => {
    clearTimeout(timer.current);
    const h = waiting.current;
    waiting.current = null; setHeld(null);
    if (!h) return;
    try {
      if (h.task.kind === 'match') setLearned((await api.verdict({ cliqId: h.task.item.cliqId, platform: h.task.item.platform, verdict: h.answer as Verdict })).thresholds);
      else await api.answerReview(h.task.item.id, h.answer);
    }
    catch (e) { await load(); setError(errorFrom(e, 'Your last answer was not saved. Please give it again.')); }
  }, [load]);
  // Leaving the page is not taking the answer back.
  useEffect(() => { window.addEventListener('pagehide', send); return () => { window.removeEventListener('pagehide', send); send(); }; }, [send]);

  const decide = useCallback((task: Task, answer: string) => {
    send();
    setError(null); setSaid(null);
    setTasks((t) => t && t.filter((x) => x.key !== task.key));
    waiting.current = { task, answer }; setHeld(waiting.current);
    timer.current = setTimeout(send, UNDO_MS);
  }, [send]);
  const undo = useCallback(() => {
    const h = waiting.current;
    if (!h) return;
    clearTimeout(timer.current); waiting.current = null; setHeld(null);
    setTasks((t) => [h.task, ...(t ?? [])]);
  }, []);

  const shown = (tasks ?? []).filter((t) => !only || t.kind === only), task = shown[0];
  const skip = useCallback(() => { if (task) setTasks((t) => t && [...t.filter((x) => x !== task), task]); }, [task]);
  const chartSaved = async (completed: number, conflict: boolean) => {
    await load();
    setSaid(conflict ? 'Saved, but it disagrees with another chart for the same kind of product. Settle it under all size charts.' : `Saved. ${completed} ${completed === 1 ? 'product now has' : 'products now have'} this chart.`);
  };

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || (e.target as HTMLElement).closest?.('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if (task?.kind === 'match' && canDecide && k === 's') decide(task, 'same');
      if (task?.kind === 'match' && canDecide && k === 'd') decide(task, 'different');
      if (task && task.kind !== 'match' && canDecide && asks(task) && /^[1-9]$/.test(k) && task.item.answers[Number(k) - 1]) decide(task, task.item.answers[Number(k) - 1].value);
      if (k === 'l') skip();
      if (k === 'z') undo();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [task, canDecide, decide, skip, undo]);

  const missing = useMemo(() => (task?.kind === 'chart' && !asks(task) ? asMissing(task.item) : null), [task]);
  const all = tasks?.length ?? 0, more = shown.length > 1;
  return (
    <Shell wide>
      <div className="mx-auto max-w-[1400px]">
        <PageHead title={all ? `${all.toLocaleString('en-IN')} ${all === 1 ? 'decision' : 'decisions'} for you` : 'Review'} actions={<Link href="/size-charts" className="btn btn-bare">All size charts</Link>}>
          Everything else runs by itself. Only what could not be settled automatically waits here.
        </PageHead>

        {all > 0 && (
          <div className="scroll-x -mx-4 mb-5 flex gap-2 px-4 py-0.5 md:mx-0 md:px-0.5" role="group" aria-label="Show">
            {[{ kind: null, label: 'Everything' }, ...KINDS].map(({ kind, label }) => {
              const n = kind ? tasks!.filter((t) => t.kind === kind).length : all;
              if (!n && kind !== only) return null;
              return <button key={label} type="button" aria-pressed={only === kind} onClick={() => setOnly(kind)} className={`btn flex-none !px-4 ${only === kind ? 'btn-main' : 'bg-surface ring-1 ring-inset ring-line hover:ring-edge'}`}>{label}<span className="num font-normal opacity-75">{n}</span></button>;
            })}
          </div>
        )}

        {error && <Notice>{error}</Notice>}
        {said && <Notice tone="success">{said}</Notice>}
        {!tasks && !error && <div className="skeleton h-[560px] rounded-lg" />}
        {tasks && !task && <Empty icon={<Check size={26} aria-hidden />} title={only && all ? 'Nothing of this kind is waiting' : 'Nothing needs you'} action={only && all ? <button type="button" className="btn btn-main" onClick={() => setOnly(null)}>Show everything</button> : undefined}>Every match, source and size chart is settled. Anything that cannot be settled automatically will appear here.</Empty>}

        {task?.kind === 'match' && <MatchTask key={task.key} item={task.item} canDecide={canDecide} onDecide={(v) => decide(task, v)} onSkip={skip} more={more} />}
        {task && task.kind !== 'match' && asks(task) && <ChoiceTask key={task.key} item={task.item} canDecide={canDecide} onAnswer={(v) => decide(task, v)} onSkip={skip} more={more} />}
        {task?.kind === 'chart' && !asks(task) && (
          <article className="card overflow-clip">
            <div className="p-5 md:p-7 xl:p-9">
              <p className="mb-6 max-w-[62ch] text-soft">No size chart was found automatically for this kind of product. Copy it from the Ajio page, or say it is not needed.</p>
              {canAddCharts ? <ChartWorkbench target={missing} onSaved={chartSaved} /> : <p className="text-soft">Your role can see which charts are missing. An analyst or admin can add them.</p>}
            </div>
            {(more || canDecide) && <div className="flex justify-end gap-1 border-t border-line p-3 md:px-5">{canDecide && <button type="button" onClick={() => decide(task, 'none_needed')} className="btn btn-bare">Not needed</button>}{more && <button type="button" onClick={skip} className="btn btn-bare"><SkipForward size={18} aria-hidden />Later</button>}</div>}
          </article>
        )}

        {task?.kind === 'match' && canDecide && (
          <p className="mt-4 text-[14px] text-mute"><span className="lg:hidden">Swipe right for the same product, left for different.</span><span className="hidden lg:inline">On the keyboard: S same product, D different, L later, Z undo.</span>
            {learned && <span className="num"> Photos {Math.round(learned.agree * 100)}% alike confirm a match by themselves, or {Math.round(learned.conflict * 100)}% when the colour names differ.{learned.labels ? ` Learned from ${learned.labels.toLocaleString('en-IN')} ${learned.labels === 1 ? 'decision' : 'decisions'}.` : ''}</span>}</p>
        )}
      </div>

      {held && (
        <div role="status" className="fixed inset-x-4 bottom-[calc(72px+env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-[460px] items-center justify-between gap-3 rounded-full bg-act py-1.5 pl-5 pr-1.5 text-on-act shadow-float md:bottom-6">
          <span className="truncate text-[15px]">{held.answer === 'same' ? 'Marked as the same product' : held.answer === 'different' ? 'Marked as different' : held.answer === 'none_needed' ? 'Marked as not needed' : 'Answer noted'}</span>
          <button type="button" onClick={undo} className="btn !text-on-act ring-1 ring-inset ring-on-act/40"><Undo2 size={17} aria-hidden />Undo</button>
        </div>
      )}
    </Shell>
  );
}
