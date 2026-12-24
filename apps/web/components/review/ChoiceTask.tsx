'use client';
/** A question with a short list of answers: which source, or which saved chart, is right. */
import { ExternalLink, SkipForward } from 'lucide-react';
import type { ReviewEntry } from '@/lib/types';
import { whenIn } from '@/components/Shell';
import { Photo } from '@/components/ui';

export function ChoiceTask({ item, canDecide, onAnswer, onSkip, more }: { item: ReviewEntry; canDecide: boolean; onAnswer: (value: string) => void; onSkip: () => void; more: boolean }) {
  const shown = item.other ?? item.product;
  return (
    <article className="card overflow-clip">
      <div className="p-5 md:p-7">
        <h2 className="title-2 max-w-[34ch]">{item.question}</h2>
        {item.products != null && item.products > 1 && <p className="mt-2 text-soft">Your answer covers {item.products.toLocaleString('en-IN')} products.</p>}
        {shown && (
          <div className="mt-5 flex items-center gap-4">
            <Photo src={shown.image ?? item.product?.image} className="w-20 flex-none rounded" />
            <div className="min-w-0"><p className="font-semibold">{shown.brand ?? item.product?.brand}</p><p className="text-soft">{shown.title}</p>
              {shown.url && <a href={shown.url} target="_blank" rel="noreferrer" className="btn btn-bare -ml-3">Check on Ajio<ExternalLink size={16} aria-hidden /></a>}</div>
          </div>
        )}
        <ul className="mt-6 grid gap-3 md:grid-cols-2">
          {item.answers.map((a, i) => (
            <li key={a.value} className="flex flex-col rounded-lg p-4 ring-1 ring-inset ring-edge md:p-5">
              <p className="break-words text-[18px] font-semibold leading-snug">{a.label}</p>
              {a.readAt && <p className="mt-1 text-[14px] text-soft">Read {whenIn(a.readAt)}</p>}
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {canDecide && <button type="button" onClick={() => onAnswer(a.value)} className="btn btn-main" aria-label={`Use ${a.label}`} aria-keyshortcuts={String(i + 1)}>Use this one</button>}
                {a.url && <a href={a.url} target="_blank" rel="noreferrer" className="btn btn-bare">See it<ExternalLink size={16} aria-hidden /></a>}
              </div>
            </li>
          ))}
        </ul>
        {!canDecide && <p className="mt-5 text-soft">Your role can view this question. A reviewer or an admin answers it.</p>}
      </div>
      {more && <div className="flex justify-end border-t border-line p-3 md:px-5"><button type="button" onClick={onSkip} className="btn btn-bare"><SkipForward size={18} aria-hidden />Later</button></div>}
    </article>
  );
}
