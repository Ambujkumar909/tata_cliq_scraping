'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Check, X, ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { api, PLATFORM_META } from '@/lib/api';
import type { ReviewItem, ReviewQueue } from '@/lib/types';
import { inr, img } from '@/lib/format';
import { Logo } from '@/components/ui';
import { ThemeToggle } from '@/components/ThemeToggle';
import { UserMenu, useMe, canDo } from '@/components/auth/chrome';

function Photo({ src, label }: { src?: string | null; label: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="h-64 w-full overflow-hidden rounded-xl bg-slate-100 dark:bg-white/[0.06] sm:h-72">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={img(src)} alt={label} className="h-full w-full object-contain" />
        ) : null}
      </div>
    </div>
  );
}

function Side({ title, s, accent }: { title: string; s: ReviewItem['anchor']; accent: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: accent }}>{title}</span>
        {s.url ? (
          <a href={s.url} target="_blank" rel="noreferrer" className="text-slate-400 hover:text-slate-700 dark:text-white/40 dark:hover:text-white">
            <ExternalLink size={13} />
          </a>
        ) : null}
      </div>
      <Photo src={s.image} label={s.title ?? title} />
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400 dark:text-white/40">{s.brand}</div>
      <div className="line-clamp-2 text-sm font-semibold text-slate-900 dark:text-white">{s.title}</div>
      <div className="flex flex-wrap gap-x-3 text-[12px] text-slate-500 dark:text-white/55">
        {s.price != null ? <span className="font-bold text-slate-900 dark:text-white">{inr(Math.round(s.price))}</span> : null}
        {s.mrp != null ? <span>MRP {inr(Math.round(s.mrp))}</span> : null}
        {s.color ? <span>{s.color}</span> : null}
      </div>
    </div>
  );
}

function Card({ item, onDecide, canDecide }: { item: ReviewItem; onDecide: (v: 'same' | 'different') => void; canDecide: boolean }) {
  const meta = PLATFORM_META[item.platform];
  // CLIQ's other photos: the competitor's picture is often one of these frames.
  const gallery = (item.anchor.images || []).filter((u) => u && u !== item.anchor.image).slice(0, 4);
  return (
    <motion.div layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -40 }}
      className="glass rounded-2xl p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="chip bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
          Too close to call
        </span>
        {item.garmentScore != null ? (
          <span className="text-[11px] text-slate-500 dark:text-white/50">
            Garment match {Math.round(item.garmentScore * 100)}% · verified needs {Math.round((item.threshold ?? 0.9) * 100)}%
          </span>
        ) : null}
        {(item.listings ?? 1) > 1 ? (
          <span className="text-[11px] text-slate-500 dark:text-white/50">Covers {item.listings} CLIQ listings of this style</span>
        ) : null}
        {item.labelConflict ? (
          <span className="text-[11px] text-amber-600 dark:text-amber-300">Colour names differ between sites</span>
        ) : null}
      </div>

      <div className="flex gap-4">
        <Side title="Tata CLIQ" s={item.anchor} accent={PLATFORM_META.tatacliq.color} />
        <Side title={item.platformLabel} s={item.candidate} accent={meta?.color ?? '#888'} />
      </div>

      {gallery.length ? (
        <div className="mt-3">
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-white/40">More CLIQ photos</div>
          <div className="grid grid-cols-4 gap-2">
            {gallery.map((u) => (
              <div key={u} className="h-24 overflow-hidden rounded-lg bg-slate-100 dark:bg-white/[0.06]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img(u)} alt="" className="h-full w-full object-contain" />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {!canDecide ? (
        <p className="mt-4 rounded-xl bg-slate-100 px-3 py-2.5 text-center text-xs text-slate-500 dark:bg-white/[0.05] dark:text-white/50">Your role can view pairs; a reviewer or admin decides them.</p>
      ) : (
      <div className="mt-4 flex gap-2">
        <button onClick={() => onDecide('same')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700">
          <Check size={16} /> Same product
        </button>
        <button onClick={() => onDecide('different')}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-200 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-rose-100 hover:text-rose-700 dark:bg-white/[0.08] dark:text-white/80 dark:hover:bg-rose-500/20 dark:hover:text-rose-200">
          <X size={16} /> Different
        </button>
      </div>
      )}
    </motion.div>
  );
}

/**
 * The audit queue. Only the highly doubtful pairs land here — clear dittos are
 * verified automatically and clear look-alikes are dropped. Every decision is
 * binding for that pair and retunes the automatic thresholds.
 */
export default function ReviewPage() {
  const me = useMe();
  const [data, setData] = useState<ReviewQueue | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await api.review()); setError(null); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (item: ReviewItem, verdict: 'same' | 'different') => {
    setData((d) => d && { ...d, total: d.total - 1, items: d.items.filter((x) => x !== item) });
    try {
      const r = await api.verdict({ cliqId: item.cliqId, platform: item.platform, verdict });
      setData((d) => d && { ...d, thresholds: r.thresholds });
    } catch (e) {
      setError((e as Error).message);
      load();
    }
  };

  const items = data?.items ?? [];
  const th = data?.thresholds;

  return (
    <main className="mx-auto max-w-4xl px-4 pb-20 pt-6 sm:px-6">
      <nav className="mb-8 flex items-center justify-between">
        <Logo />
        <div className="flex items-center gap-2">
          <Link href="/" className="flex items-center gap-1.5 rounded-full bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.1]">
            <ArrowLeft size={13} /> Back to catalog
          </Link>
          <ThemeToggle />
          <UserMenu />
        </div>
      </nav>

      <header className="mb-6">
        <h1 className="flex items-center gap-2 font-display text-3xl font-extrabold text-slate-900 dark:text-white">
          <ShieldCheck className="text-emerald-500" /> Ditto review
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-white/55">
          Only pairs too close to call automatically are here. Your answer is final for that pair, and every answer
          makes the automatic check sharper.
        </p>
        {th ? (
          <p className="mt-2 flex items-center gap-1.5 text-[12px] text-slate-400 dark:text-white/40">
            <Sparkles size={12} /> Auto-verify at {Math.round(th.agree * 100)}% garment match
            ({Math.round(th.conflict * 100)}% when colour names differ) · learned from {th.labels} review{th.labels === 1 ? '' : 's'}
          </p>
        ) : null}
      </header>

      {error ? <div className="mb-4 rounded-xl bg-rose-500/10 px-4 py-3 text-sm text-rose-600 dark:text-rose-300">{error}</div> : null}

      {data && !items.length ? (
        <div className="glass rounded-2xl px-6 py-14 text-center">
          <Check className="mx-auto mb-3 text-emerald-500" size={28} />
          <div className="font-semibold text-slate-900 dark:text-white">Nothing to review</div>
          <div className="mt-1 text-sm text-slate-500 dark:text-white/50">Every compared pair was decided automatically.</div>
        </div>
      ) : null}

      <div className="flex flex-col gap-4">
        <AnimatePresence initial={false}>
          {items.map((it) => (
            <Card key={`${it.cliqId}-${it.platform}`} item={it} onDecide={(v) => decide(it, v)} canDecide={canDo(me, 'review:decide')} />
          ))}
        </AnimatePresence>
      </div>
    </main>
  );
}
