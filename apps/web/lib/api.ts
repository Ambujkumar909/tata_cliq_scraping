import type {
  ProductPage, Comparison, Stats, Insights, MatchReport, ResolveResult, SavedReportPage,
  RecentSearchPage, ExportFacets, ExportFilters, ExportPreview, ExportFormat,
  ImportJob, ImportPreview, ReviewQueue, ReviewEntries, Automation, MissingCharts, SavedChart, ReadChart, ChartPaste,
  DataFile, DataFileCheck, DataFileKind, DataConflicts, BrowsePage,
} from './types';
import { errorText, OFFLINE, ReaderError } from './messages';

// Same-origin: app/api/[...path]/route.ts forwards to the API with the token,
// so the browser never holds a credential for it.
const BASE = '/api';

/**
 * A lapsed session sends the user to sign in (and back here afterwards); a
 * password that must be changed first sends them to their account page.
 */
function authRedirect(status: number, error?: string) {
  if (typeof window === 'undefined') return;
  const here = `${window.location.pathname}${window.location.search}`;
  if (status === 401 && !window.location.pathname.startsWith('/login')) window.location.assign(`/login?next=${encodeURIComponent(here)}`);
  else if (status === 403 && error === 'password_change_required' && !window.location.pathname.startsWith('/account')) window.location.assign('/account?force=1');
}

/** Turns a failed answer into an Error whose message is ready to show (lib/messages.ts). */
async function fail(res: Response): Promise<never> {
  let body: { error?: string; message?: string } | null = null;
  try { body = await res.json(); } catch { /* an empty or non-JSON answer */ }
  authRedirect(res.status, body?.error);
  throw new ReaderError(errorText(body?.error, res.status, body?.message));
}

/** One request. A lost connection reads as such, never as the browser's own wording. */
async function send(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try { res = await fetch(`${BASE}${path}`, { cache: 'no-store', ...init }); } catch { throw new ReaderError(OFFLINE); }
  if (!res.ok) await fail(res);
  return res;
}

async function get<T>(path: string, params?: Record<string, string | number | boolean>): Promise<T> {
  const qs = params ? `?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}` : '';
  return (await send(`${path}${qs}`)).json();
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  return (await send(path, { method: 'POST', ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })).json();
}

/**
 * Send a spreadsheet as a raw body.
 *
 * Not multipart: the payload is exactly one file, so wrapping it in form
 * boundaries only adds a parser on the far end. The filename rides in the
 * query string because that is all the server needs from it.
 */
async function upload<T>(file: File, dryRun: boolean): Promise<T> {
  const qs = new URLSearchParams({ filename: file.name });
  if (dryRun) qs.set('dryRun', 'true');
  return (await send(`/import?${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file })).json();
}

/**
 * Only a fallback for renders that happen before the API reports its own limit,
 * REPORT_TTL_HOURS on the API is the source of truth. Keep the two in step.
 */
export const DEFAULT_TTL_HOURS = 168;

export const api = {
  products: (params: {
    q?: string;
    brand?: string;
    page?: number;
    pageSize?: number;
    sort?: string;
    comparedOnly?: boolean;
  }) => get<ProductPage>('/products', params as Record<string, string | number | boolean>),

  /** Compared products with every filter, order and count (lib/browse.ts writes the query). */
  browse: (query: string) => get<BrowsePage>(`/browse?${query}`),

  product: (id: string, refresh = false) =>
    get<Comparison>(`/products/${id}`, refresh ? { refresh: true } : undefined),

  /** Resolve a pasted Tata CLiQ product link (or bare id) into a comparable product. */
  resolve: (url: string) => get<ResolveResult>('/resolve', { url }),

  report: (id: string, refresh = false) =>
    get<MatchReport>(`/products/${id}/report`, refresh ? { refresh: true } : undefined),

  /**
   * Starts a comparison ahead of the press that will ask for it. The server runs
   * one comparison however many callers want it. Never throws: a failed warm-up
   * only means a normal load.
   */
  prefetch: (id: string) => {
    fetch(`${BASE}/products/${id}/prefetch`, { method: 'POST' }).catch(() => {});
  },

  /** The audit queue: only the highly doubtful pairs, closest calls first. */
  review: () => get<ReviewQueue>('/review'),

  /** A reviewer's decision on one pair. Binding for that pair, and it trains the thresholds. */
  verdict: async (body: { cliqId: string; platform: string; verdict: 'same' | 'different' }) => {
    const res = await send('/review/verdict', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return res.json() as Promise<{ remaining: number; thresholds: ReviewQueue['thresholds'] }>;
  },

  /** Questions other than matches: sources that differ, charts that differ or are missing. */
  reviewItems: (kind: 'conflict' | 'chart') => get<ReviewEntries>('/review/items', { kind, pageSize: 200 }),
  /** Everything waiting for a person, of every kind. */
  reviewCount: () => get<ReviewEntries>('/review/items', { pageSize: 1 }).then((r) => r.total),
  answerReview: async (id: string, answer: string) => {
    await send('/review/items/answer', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, answer }) });
  },
  /** What runs by itself: each job's state, last and next run. */
  automation: () => get<Automation>('/automation'),

  /** Every comparison already generated and saved, newest first. */
  savedReports: (params: { q?: string; page?: number; pageSize?: number; freshOnly?: boolean } = {}) =>
    get<SavedReportPage>('/reports', params as Record<string, string | number | boolean>),

  /** Products looked up by link inside the recency window, newest first. */
  recent: (limit?: number) =>
    get<RecentSearchPage>('/recent', limit ? { limit } : undefined),

  /** Unpin one recent search. The saved comparison survives. */
  forgetRecent: async (id: string) => { await send(`/recent/${encodeURIComponent(id)}`, { method: 'DELETE' }); },

  // ── Bulk import ────────────────────────────────────────────
  /**
   * Read a sheet without comparing anything, so the user can confirm it was
   * understood before starting a run that may take hours.
   */
  importPreview: (file: File) => upload<ImportPreview>(file, true),

  /** Upload for real. Returns immediately with a job to poll. */
  importStart: (file: File) => upload<ImportJob>(file, false),

  importJobs: (limit = 20) => get<{ total: number; jobs: ImportJob[] }>('/import', { limit }),

  importJob: (
    id: string,
    opts: { items?: boolean; page?: number; pageSize?: number; filter?: string } = {},
  ) => get<ImportJob>(`/import/${id}`, opts as Record<string, string | number | boolean>),

  importCancel: (id: string) => post<ImportJob>(`/import/${id}/cancel`),
  importResume: (id: string) => post<ImportJob>(`/import/${id}/resume`),

  importExportUrl: (id: string) => `${BASE}/import/${id}/export.xlsx`,

  /** A blank sheet in the shape we accept, with worked examples. */
  importTemplateUrl: () => `${BASE}/import/template.xlsx`,

  // ── Size charts ────────────────────────────────────────────
  /** The Ajio charts to add next, the one that completes the most products first. */
  missingCharts: () => get<MissingCharts>('/size-charts/missing', { limit: 500 }),
  savedCharts: () => get<{ total: number; items: SavedChart[] }>('/size-charts'),
  /** Reads a pasted chart and says what was understood. Saves nothing. */
  readChart: (paste: ChartPaste) => post<ReadChart>('/size-charts/preview', paste),
  saveChart: (body: ChartPaste & { url: string; confirmed: true; brand?: string; gender?: string; category?: string; fit?: string }) =>
    post<{ chart: SavedChart; appliesTo: number; conflict: boolean }>('/size-charts', body),
  removeChart: async (id: string) => { await send(`/size-charts/${encodeURIComponent(id)}`, { method: 'DELETE' }); },

  // ── Ajio data files ────────────────────────────────────────
  dataFiles: () => get<{ total: number; items: DataFile[] }>('/data-files'),
  dataConflicts: () => get<DataConflicts>('/data-files/conflicts'),
  /** Without `confirm` the file is only read, and the answer says what saving it would do. */
  sendDataFile: async (file: File, kind: DataFileKind, source: string, confirm: boolean) => {
    const qs = new URLSearchParams({ filename: file.name, kind, ...(source && { source }), ...(confirm && { confirm: 'true' }) });
    return (await send(`/data-files?${qs}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file })).json() as Promise<DataFileCheck>;
  },
  removeDataFile: async (id: string) => { await send(`/data-files/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  dataTemplateUrl: (kind: DataFileKind) => `${BASE}/data-files/template.xlsx?kind=${kind}`,

  stats: () => get<Stats>('/stats'),

  insights: (limit = 12) => get<Insights>('/insights', { limit }),

  /**
   * Filter values with counts. Pass the current filter set and each count comes
   * back as what that value would select alongside everything else already
   * chosen: the counts move as the panel is narrowed.
   */
  exportFacets: (filters: Partial<ExportFilters> = {}) =>
    get<ExportFacets>(`/export/facets?${exportQuery(filters)}`),

  /** How many rows a filter set selects, asked before building the file. */
  exportPreview: (filters: Partial<ExportFilters>) =>
    get<ExportPreview>(`/export/preview?${exportQuery(filters)}`),

  /**
   * The download URL for either format. Handed to the browser as a plain
   * navigation rather than fetched: the browser then handles the download, the
   * progress and the filename from Content-Disposition, none of which is worth
   * reimplementing.
   */
  exportUrl: (filters: Partial<ExportFilters>, format: ExportFormat = 'xlsx') =>
    `${BASE}/export/comparisons.${format}?${exportQuery(filters)}`,
};

/** Serialise export filters. Repeated keys, so values may contain commas. */
export function exportQuery(f: Partial<ExportFilters>): string {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  for (const c of f.categories ?? []) p.append('category', c);
  for (const g of f.genders ?? []) p.append('gender', g);
  for (const b of f.brands ?? []) p.append('brand', b);
  for (const s of f.sizes ?? []) p.append('size', s);
  if (f.position && f.position !== 'all') p.set('position', f.position);
  if (f.matched && f.matched !== 'all') p.set('matched', f.matched);
  if (f.freshOnly) p.set('freshOnly', 'true');
  if (f.minPrice != null) p.set('minPrice', String(f.minPrice));
  if (f.maxPrice != null) p.set('maxPrice', String(f.maxPrice));
  return p.toString();
}
