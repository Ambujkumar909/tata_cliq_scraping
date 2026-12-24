'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from './api';
import { asProduct, CATALOGUE_SORTS, readLook, writeLook, type Look } from './browse';
import { errorFrom } from './messages';
import type { BrowsePage, ProductListItem } from './types';

const PAGE_SIZE = 48;

/**
 * The list a page address describes, and the ways to change it. Ticking a
 * filter adds a step to the browser's history, so Back takes it off again;
 * typing does not, or Back would go letter by letter.
 *
 * @param memory where this screen's last filters are kept until the browser tab closes
 * @param firstSort the order used until another is chosen
 */
export function useBrowse(memory: string, firstSort: string) {
  const params = useSearchParams().toString();
  const look = useMemo(() => readLook(new URLSearchParams(params)), [params]);
  const [page, setPage] = useState<Omit<BrowsePage, 'items'> | null>(null);
  const [items, setItems] = useState<ProductListItem[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0), at = useRef(1), ready = useRef(false);

  const go = useCallback((next: Look, how: 'step' | 'typing' = 'step') => {
    const query = writeLook(next);
    try { sessionStorage.setItem(memory, query); } catch { /* storage is off in private windows */ }
    window.history[how === 'step' ? 'pushState' : 'replaceState'](null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, [memory]);

  const read = useCallback(async (pageNo = 1) => {
    const turn = ++latest.current;
    setLoading(true); setError(null);
    try {
      if (look.scope === 'all') {
        const sort = CATALOGUE_SORTS.some((s) => s.value === look.sort) ? look.sort : 'relevance';
        const r = await api.products({ q: look.q, sort, page: pageNo, pageSize: PAGE_SIZE });
        if (turn !== latest.current) return;
        setTotal(r.total); setItems((all) => (pageNo === 1 ? r.items : [...all, ...r.items]));
        // The one-tap views stay in reach from here, so their counts are read once.
        setPage((p) => { if (!p) api.browse('pageSize=1').then(({ items: _, ...rest }) => setPage((x) => x ?? rest)).catch(() => {}); return p; });
      } else {
        const query = new URLSearchParams(writeLook(look));
        if (!look.sort || CATALOGUE_SORTS.some((s) => s.value === look.sort)) query.set('sort', firstSort);
        query.set('page', String(pageNo)); query.set('pageSize', String(PAGE_SIZE));
        const { items: found, ...rest } = await api.browse(query.toString());
        if (turn !== latest.current) return;
        setPage(rest); setTotal(rest.total);
        const next = found.map(asProduct);
        setItems((all) => (pageNo === 1 ? next : [...all, ...next]));
      }
      at.current = pageNo;
    } catch (e) { if (turn === latest.current) setError(errorFrom(e, 'The products could not be loaded. Please try again.')); }
    finally { if (turn === latest.current) setLoading(false); }
  }, [look, firstSort]);

  useEffect(() => {
    // Coming back from another screen, the list is as it was left. A plain
    // visit in a new tab starts with everything.
    if (!ready.current) {
      ready.current = true;
      let last = '';
      try { last = sessionStorage.getItem(memory) ?? ''; } catch { /* as above */ }
      if (!params && last) { window.history.replaceState(null, '', `${window.location.pathname}?${last}`); return; }
    } else if (!params) { try { sessionStorage.removeItem(memory); } catch { /* as above */ } }
    read(1);
  }, [read, params, memory]);

  return { look, go, page, items, setItems, total, loading, error, read, more: () => read(at.current + 1) };
}
export type Browsing = ReturnType<typeof useBrowse>;
