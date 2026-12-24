'use client';
import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '@/lib/api';
import type { RecentSearch } from '@/lib/types';
import { inr, since } from '@/lib/format';
import { answer } from './ProductCard';
import { Photo } from './ui';

const TONE = { lose: 'text-lose', win: 'text-win', tie: 'text-soft', none: 'text-mute' };

/**
 * Products compared from a pasted link or an imported sheet. They are kept out
 * of the catalogue on purpose, so this row is the quick way back to them until
 * they age out.
 */
export function RecentSearches({ onOpen, version = 0 }: { onOpen: (id: string) => void; version?: number }) {
  const [items, setItems] = useState<RecentSearch[]>([]);
  const [ttl, setTtl] = useState(48);
  useEffect(() => { api.recent().then((r) => { setItems(r.items); setTtl(r.ttlHours); }).catch(() => {}); }, [version]);
  // Removed at once; if the server missed it, the product is simply back on the next visit.
  const forget = useCallback((id: string) => { setItems((x) => x.filter((p) => p.id !== id)); api.forgetRecent(id).catch(() => {}); }, []);
  if (!items.length) return null;
  const days = Math.max(1, Math.round(ttl / 24));
  return (
    <section className="mt-9 md:mt-11" aria-labelledby="recent">
      <div className="flex flex-wrap items-baseline gap-x-4">
        <h2 id="recent" className="title-2">Compared recently</h2>
        <p className="text-[14px] text-mute">Kept here for {days === 1 ? 'a day' : `${days} days`}</p>
      </div>
      <ul className="scroll-x -mx-4 mt-3 flex gap-3 px-4 py-1 md:-mx-1 md:px-1">
        {items.map((p) => {
          const a = answer(p);
          return (
            <li key={p.id} className="card relative w-[272px] flex-none">
              <button type="button" onClick={() => onOpen(p.id)} className="flex w-full items-center gap-3.5 rounded-lg p-2.5 pr-11 text-left">
                <Photo src={p.image} className="h-[84px] w-[66px] flex-none rounded" />
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold">{p.brand}</span>
                  <span className="price mt-0.5 block text-[18px]">{inr(p.price)}</span>
                  <span className={`num block truncate text-[13px] font-semibold ${TONE[a.kind]}`}>{a.text}</span>
                  <span className="block text-[13px] text-mute">{since(p.searchedAt)}</span>
                </span>
              </button>
              <button type="button" onClick={() => forget(p.id)} aria-label={`Remove ${p.title} from this row`} className="absolute right-0 top-0 grid h-11 w-11 place-items-center rounded-full text-mute hover:text-ink"><X size={16} /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
