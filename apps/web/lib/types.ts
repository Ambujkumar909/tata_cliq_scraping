export type Platform = 'tatacliq' | 'myntra' | 'ajio';

/** One product's result across the shops asked (the API's matching/proof.mjs). */
export type Outcome = 'matched' | 'review' | 'no_match' | 'not_checked';

export interface ComparisonSummary {
  /** Proven pairs only. */
  matchedCount: number;
  /** Look-alikes waiting for a reviewer; their prices are not compared. */
  reviewCount?: number;
  outcome?: Outcome;
  /** Shops whose price was read too long ago to be called today's. */
  pricesOutdated?: Platform[];
  prices: Partial<Record<Platform, number>>;
  cheapest: { platform: Platform; price: number } | null;
  matchedAt: string;
}

export interface ProductListItem {
  id: string;
  brand: string;
  title: string;
  color: string | null;
  mrp: number | null;
  price: number | null;
  currency: string;
  discountPercent: number | null;
  rating: number | null;
  ratingCount: number | null;
  image: string | null;
  url: string | null;
  priceAt?: string | null;
  priceOutdated?: boolean;
  category?: { l1: string | null; l2: string | null; l3: string | null };
  comparison: ComparisonSummary | null;
}

export interface CompetitorProduct {
  id: string;
  brand: string;
  title: string;
  color: string | null;
  mrp: number | null;
  price: number | null;
  currency: string;
  discountPercent: number | null;
  rating: number | null;
  ratingCount: number | null;
  image: string | null;
  url: string | null;
  priceAt?: string | null;
  /** Values that came from a brand's or supplier's file, and who gave them. */
  sources?: Record<string, { source: string; at: string }>;
  sizes: string[];
  inventory: { size: string; available: boolean; count: number | null }[];
}

export interface ImageCheck {
  deltaE: number | null;
  colorConfirmed: boolean | null;
}

export interface AmbiguousCandidate {
  title: string;
  brand: string;
  price: number | null;
  mrp: number | null;
  color: string | null;
  url: string | null;
  image: string | null;
  score: number | null;
}

export interface SourceConflict {
  field: string;
  label: string;
  values: { value: string | number | boolean | string[]; source: string; at: string | null }[];
}

export interface CompetitorMatch {
  status: 'matched' | 'no_match' | 'color_mismatch' | 'no_results' | 'blocked' | 'error' | 'ambiguous';
  /** Populated when status is 'ambiguous': near-tied candidates with differing prices. */
  candidates?: AmbiguousCandidate[];
  rejectedBy?: string;
  /** 'verified' and 'human' are proof; anything else waits for a reviewer. */
  verification?: { level?: string; via?: string };
  /** The shop did not answer everything, so "no match" would be too strong. */
  searchIncomplete?: boolean;
  timing?: { sweepIncomplete?: boolean };
  /** Two sources that disagree about one value of this listing. */
  conflicts?: SourceConflict[];
  /** Set when this 'no ditto' is a recent check being reused, not a fresh search. */
  checkedAt?: string;
  query?: string;
  score?: number;
  colorDiffers?: boolean;
  imageCheck?: ImageCheck;
  reasons?: Record<string, any>;
  product?: CompetitorProduct;
  nearest?: { brand: string; title: string; price: number | null; score?: number };
  reason?: string;
}

export interface Comparison {
  anchor: ProductListItem & { styleCode?: string | null };
  competitors: Record<'myntra' | 'ajio', CompetitorMatch>;
  summary: ComparisonSummary;
  matchedAt: string;
}

export interface Stats {
  products: number;
  brands: number;
  comparisons: number;
  cliqCheapest: number;
  cliqCheapestPct: number;
  outcomes?: Record<Outcome, number>;
  positioning: { win: number; tie: number; lose: number; total: number; avgUndercut: number };
  topBrands: { name: string; count: number }[];
  loadedAt: string;
}

export interface InsightRow {
  id: string;
  brand: string;
  title: string;
  image: string | null;
  cliqPrice: number;
  competitor: { platform: Platform; price: number };
  gap: number;
  prices: Partial<Record<Platform, number>>;
}

export interface Insights {
  undercuts: InsightRow[];
  wins: InsightRow[];
}

export interface ResolveResult {
  id: string;
  /** false when the product was fetched on demand rather than ingested. */
  inCatalog: boolean;
  /** When this lookup pinned the product to the recent-searches strip. */
  searchedAt?: string;
  product: ProductListItem;
}

/** A product looked up by link, pinned above the catalog until it ages out. */
export interface RecentSearch extends ProductListItem {
  searchedAt: string;
  ageHours: number;
  /** How much longer it stays pinned. */
  expiresInHours: number;
  /** 'link' means it is not in the catalogue, so the recent list is its only way back. */
  source: 'catalog' | 'link';
}

export interface RecentSearchPage {
  total: number;
  ttlHours: number;
  items: RecentSearch[];
}

// ── Product Match Comparison Report ───────────────────────────
export type Verdict = 'best' | 'moderate' | 'low' | 'na';

export interface ReportCell {
  column: string;
  value: string | null;
  raw?: number | boolean | null;
  agreement?: number | null;
  deltaE?: number | null;
  verdict: Verdict;
}

export interface ReportRow {
  label: string;
  cells: ReportCell[];
  emphasis?: boolean;
}

export interface ReportGroup {
  id: 'product' | 'pricing' | 'specifications' | 'content' | 'scores';
  title: string;
  rows: ReportRow[];
}

export interface ReportColumn {
  key: string;
  platform: Platform;
  label: string;
  role: 'source' | string;
  status: string;
  /** False for a pair waiting for a reviewer: shown, but not compared on price. */
  proven?: boolean;
  priceAt?: string | null;
  priceOutdated?: boolean;
  matchType: string | null;
  score: number | null;
  url: string | null;
  detailAvailable: boolean;
  detailReason: string | null;
}

export interface ReportDecision {
  bestMatch: {
    platform: Platform;
    label: string;
    title: string | null;
    score: number;
    matchType: string;
  } | null;
  matchType: string;
  confidence: number | null;
  whyThisMatch: string[];
  differencesFound: string[];
  catalogInsights: string[];
  recommendedAction: string;
  posture: 'undercut' | 'winning' | 'parity' | 'unknown';
}

/** One measurement on one platform, in both units where published. */
export interface SizeMeasurement {
  /** Midpoint when the platform published a range. */
  inch: number | null;
  cm: number | null;
  /** Present only when the platform published a span, e.g. "36 - 38". */
  inchRange?: [number, number];
  cmRange?: [number, number];
}

export interface SizeChartCell {
  values: Partial<Record<Platform, SizeMeasurement | null>>;
  /** 'match' · 'mismatch' · 'single' (only one platform published it) · 'na'. */
  status: 'match' | 'mismatch' | 'single' | 'incomparable' | 'na';
  /** Why an 'incomparable' cell is one: 'half_measure', 'unit_label' or 'method'. */
  reason?: string;
  /** Largest gap between platforms, in inches. */
  delta: number | null;
  severity: 'minor' | 'major' | null;
  low?: Platform | null;
  high?: Platform | null;
}

export interface SizeChartRow {
  size: string;
  labels: Partial<Record<Platform, string | null>>;
  brandSizes: Partial<Record<Platform, string | null>>;
  available: Partial<Record<Platform, boolean | null>>;
  /** Footwear only: how each platform labels this shoe on the UK/US/EU scales. */
  scales: Partial<Record<Platform, { uk: string | null; us: string | null; euro: string | null } | null>>;
  /** Set when exactly one platform sells this size: a gap in the range, not a mismatch. */
  onlyOn: Platform | null;
  cells: Record<string, SizeChartCell>;
}

export interface SizeChartComparison {
  platforms: Platform[];
  /** Why a platform contributes no chart: 'akamai-ip-block', 'no_match', 'not_published'… */
  unavailable: Partial<Record<Platform, string>>;
  axes: { key: string; axis: string; basis: 'garment' | 'body'; label: string }[];
  unit: 'inch';
  tolerance: { matchIn: number; majorIn: number };
  images: Partial<Record<Platform, string | null>>;
  /** Where each chart came from; 'pasted' ones were copied off the product page by a person. */
  sources?: Partial<Record<Platform, { via: 'page' | 'pasted' | 'brand_file'; shared: boolean; url?: string; addedBy?: string | null; at?: string }>>;
  /** Values left out because they cannot be right, one sentence each. */
  problems?: string[];
  rows: SizeChartRow[];
  flags: {
    size: string; axis: string; delta: number;
    severity: 'minor' | 'major'; low: Platform; high: Platform; text: string;
  }[];
  summary: {
    comparedCells: number;
    matched: number;
    minor: number;
    major: number;
    sizesOnlyOnOnePlatform: { size: string; platform: Platform }[];
    verdict: 'consistent' | 'minor_variance' | 'mismatch' | 'single_source' | 'not_comparable';
    /** The one sentence to show first. */
    headline?: string;
    notes?: string[];
  };
}

export interface MatchReport {
  kind: string;
  generatedAt: string;
  matchedAt: string | null;
  /** True when this report replayed a saved comparison instead of re-scraping. */
  cached?: boolean;
  savedAt?: string | null;
  ageHours?: number | null;
  ttlHours?: number;
  header: {
    listingId: string | null;
    url: string | null;
    title: string | null;
    brand: string | null;
    image: string | null;
    overallConfidence: number | null;
    matchType: string;
    matchReason: string;
    /**
     * Set when the platforms' size charts were comparable. severity 'none'
     * means they agree; null means nothing was comparable, which is NOT the
     * same as agreement.
     */
    sizeChartFlag: {
      severity: 'none' | 'minor' | 'major';
      label: string;
      detail: string;
      counts?: { major: number; minor: number; compared: number };
    } | null;
  };
  columns: ReportColumn[];
  groups: ReportGroup[];
  /** Null when no platform published a size chart for this product. */
  sizeChart: SizeChartComparison | null;
  /** The chart that stands for the Ajio listing, and where it came from. */
  ajioChart?: AjioChart | null;
  decision: ReportDecision;
  legend: { verdict: Verdict; label: string }[];
  summary: ComparisonSummary;
}

export interface ProductPage {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  items: ProductListItem[];
}

/** One row of the saved-reports list. */
export interface SavedReport {
  id: string;
  brand: string | null;
  title: string | null;
  image: string | null;
  url: string | null;
  matchType: string;
  confidence: number | null;
  bestPlatform: Platform | null;
  matchedCount: number;
  reviewCount?: number;
  outcome?: Outcome;
  pricesOutdated?: Platform[];
  prices: Partial<Record<Platform, number>>;
  cheapest: { platform: Platform; price: number } | null;
  matchedAt: string | null;
  ageHours: number | null;
  /** Recent enough to show as it is; an older one is read again when opened. */
  fresh: boolean;
  expiresInHours: number | null;
  /** 'link' means it was pasted in, so it never appears in the catalog grid. */
  source: 'catalog' | 'link';
}

export interface SavedReportPage {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  ttlHours: number;
  freshCount: number;
  items: SavedReport[];
}

// ── Bulk import ───────────────────────────────────────────────

export type ImportStatus = 'queued' | 'running' | 'paused' | 'done' | 'cancelled' | 'failed';

/** What the parser found, before any scraping is committed to. */
export interface ImportPreview {
  dryRun: true;
  filename: string;
  rowsScanned: number;
  linksFound: number;
  duplicates: number;
  total: number;
  withHints: number;
  warnings?: { code: string; message: string }[];
  sample: { id: string; sheet: string; row: number; hints: Record<string, string> }[];
}

export interface ImportRow {
  id: string;
  sheet: string;
  row: number;
  sourceRows: (number | { sheet: string; row: number })[];
  hints: Record<string, string>;
  state: 'pending' | 'done' | 'error';
  status: 'matched' | 'review' | 'no_match' | 'not_checked' | 'error' | null;
  error: string | null;
  cached: boolean;
  /** Whether our match agreed with a competitor URL the sheet supplied. */
  agreement: 'agreed' | 'disagreed' | null;
  brand?: string;
  title?: string;
  matchedCount?: number;
  prices?: Partial<Record<Platform, number>>;
}

export interface ImportJob {
  id: string;
  filename: string;
  /** Who started it (only they and admins see the job). */
  createdBy?: string | null;
  createdByName?: string | null;
  /** In the job list: listings not yet processed. */
  pending?: number;
  /** In the job list: listings a platform cut short, waiting for the re-check pass. */
  rechecking?: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  status: ImportStatus;
  rowsScanned: number;
  linksFound: number;
  duplicates: number;
  total: number;
  done: number;
  matched: number;
  noMatch: number;
  review?: number;
  notChecked?: number;
  failed: number;
  fromCache: number;
  hintAgreed: number;
  hintDisagreed: number;
  concurrency: number;
  percent: number;
  remaining: number;
  etaSeconds: number | null;
  note?: string;
  error?: string;
  /** While paused: when it goes on by itself. */
  resumesAt?: string | null;
  warnings?: { code: string; message: string }[];
  /** Once it is done: how many products have each detail, shop by shop. */
  completeness?: { sites: Partial<Record<Platform, { label: string; products: number; fields: Record<string, { label: string; filled: number; otherSource?: number; missing: number }> }>> } | null;
  rows?: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    items: ImportRow[];
  };
}

// ── Excel export ──────────────────────────────────────────────

/** One selectable filter value, with how many saved comparisons carry it. */
export interface Facet {
  value: string;
  label: string;
  count: number;
}

export interface ExportFacets {
  /** Rows the current filter selects. */
  total: number;
  /** Rows saved in total, whatever the filter, for the "nothing saved" state. */
  savedTotal: number;
  categories: Facet[];
  genders: Facet[];
  /** Sizes the matched Myntra and Ajio listings offer; Tata CLiQ publishes none. */
  sizes: Facet[];
  brands: Facet[];
  positions: Facet[];
  matchedCount: number;
  freshCount: number;
  priceRange: { min: number; max: number } | null;
}

/** Competitive position of CLiQ against the cheapest matched rival. */
export type Posture = 'all' | 'undercut' | 'winning' | 'parity';

/** Both formats carry the same rows; they differ in who reads them. */
export type ExportFormat = 'xlsx' | 'pdf';

export interface ExportFilters {
  q: string;
  categories: string[];
  genders: string[];
  sizes: string[];
  brands: string[];
  position: Posture;
  matched: 'all' | 'matched' | 'unmatched';
  freshOnly: boolean;
  minPrice: number | null;
  maxPrice: number | null;
}

/** What a filter set selects, answered before the workbook is built. */
export interface ExportPreview {
  count: number;
  matched: number;
  undercut: number;
  cliqCheapest: number;
  totalGap: number;
  filename: string;
  pdfFilename: string;
  description: string;
  sample: {
    brand: string | null;
    title: string | null;
    categoryLabel: string;
    cliqPrice: number | null;
    priceGap: number | null;
    position: string;
  }[];
}

export interface ReviewSide {
  id?: string; brand?: string; title?: string; image?: string | null; images?: string[];
  url?: string | null; mrp?: number | null; price?: number | null; color?: string | null;
}

export interface ReviewItem {
  cliqId: string;
  platform: 'myntra' | 'ajio';
  platformLabel: string;
  garmentScore: number | null;
  threshold: number | null;
  labelConflict: boolean;
  /** CLiQ listings (sizes of one style) this pair stands for; one verdict covers them all. */
  listings?: number;
  anchor: ReviewSide;
  candidate: ReviewSide;
  matchedAt: string;
}

export interface ReviewQueue {
  total: number;
  items: ReviewItem[];
  thresholds: { agree: number; conflict: number; labels: number };
}

/** One question waiting for a person, with the only answers it takes. */
export interface ReviewEntry {
  id: string;
  kind: 'match' | 'conflict' | 'chart';
  issue?: 'charts_disagree' | 'chart_missing';
  question: string;
  products: number | null;
  product: (ReviewSide & { cliqId: string }) | null;
  other: (ReviewSide & { platform: Platform }) | null;
  group?: { brand: string | null; gender: string | null; category: string | null; fit: string | null };
  answers: { value: string; label: string; readAt?: string | null; url?: string | null }[];
}
export interface ReviewEntries { total: number; counts: Record<ReviewEntry['kind'], number>; page: number; totalPages: number; items: ReviewEntry[] }

// ── Automatic updates ─────────────────────────────────────────

export type AutoKey = 'prices' | 'matches' | 'charts';
export interface AutoRun { startedAt: string; finishedAt: string | null; result: 'done' | 'partial' | 'failed'; checked: number; updated: number; review: number }
export interface AutoJob {
  key: AutoKey;
  state: 'idle' | 'running' | 'paused' | 'off';
  lastRun: AutoRun | null;
  nextRunAt: string | null;
  progress: { done: number; total: number } | null;
  paused: { reason: string; shop: 'myntra' | 'ajio' | null; until: string | null } | null;
}
export interface Automation { jobs: AutoJob[]; history: (AutoRun & { key: AutoKey })[] }

export interface AjioChart {
  route: 'own' | 'same_product' | 'brand' | 'missing';
  via: string | null;
  ajioOwn: boolean;
  source: string;
  listings?: number;
  links: string[];
  readAt: string | null;
  sizes: { size: string; brandSize?: string | null; measurements: { name: string; measures: 'garment' | 'body'; cm?: number | null; inch?: number | null; cmRange?: [number, number]; inchRange?: [number, number] }[] }[];
  message?: string | null;
}

// ── Size chart desk ───────────────────────────────────────────

interface ChartKey { brand: string | null; gender: string | null; category: string | null; fit: string | null }

/** One chart to add: a brand, gender, category and fit, and what it completes. */
export interface MissingChart extends ChartKey {
  key: string;
  products: number;
  example: { cliqId: string; title: string | null; url: string; image: string | null };
}

export interface SavedChart extends ChartKey {
  id: string;
  via: 'pasted' | 'brand_file';
  platform: Platform;
  url: string;
  addedBy: string | null;
  at: string;
  unit: 'inch' | 'cm' | null;
  basis: 'garment' | 'body' | null;
  sizes: string[];
  conflict: boolean;
}

export interface MissingCharts {
  platform: Platform;
  /** Charts to add, and the products they would complete. */
  total: number;
  products: number;
  items: MissingChart[];
  conflicts: (ChartKey & { key: string; charts: SavedChart[] })[];
}

/** What was understood from a pasted chart. Nothing is saved until it is confirmed. */
export interface ReadChart {
  savable: boolean;
  questions: ('unit' | 'basis')[];
  errors: string[];
  warnings: string[];
  unit: 'inch' | 'cm' | null;
  basis: 'garment' | 'body' | null;
  columns: string[];
  rows: { size: string; brandSize: string | null; values: Record<string, string> }[];
}
export interface ChartPaste { text?: string; html?: string; unit?: 'inch' | 'cm'; basis?: 'garment' | 'body' }

// ── Ajio data files ───────────────────────────────────────────

export type DataFileKind = 'brand' | 'supplier';
interface DataFileCounts { rowsRead: number; accepted: number; rejected: number; repeated: number; changed: number; charts: number; shownNow: number; linksToCheck: number }
export interface DataFile extends DataFileCounts { id: string; kind: DataFileKind; source: string; filename: string; at: string; addedBy: string | null }
export interface DataFileCheck extends DataFileCounts {
  saved: boolean;
  kind: DataFileKind;
  source: string;
  filename: string;
  /** Each heading in the file, and what it was read as. */
  columns: { heading: string; readAs: string }[];
  ignoredColumns: string[];
  rejectedRows: { row: number; listing?: string; reason: string }[];
  changes: { row: number; listing: string; field: string; from: unknown; to: unknown }[];
  warnings: { row: number; listing: string; message: string }[];
}
export interface DataConflicts { total: number; items: { id: string; brand: string | null; title: string | null; url: string | null; conflicts: SourceConflict[] }[] }

/** GET /browse: compared products, filtered, sorted and counted by the API. */
export interface BrowseItem {
  id: string; brand: string | null; title: string | null; image: string | null; url: string | null; color: string | null;
  category: string | null; categoryLabel: string | null; gender: string | null; mrp: number | null; discountPercent: number | null;
  prices: Partial<Record<Platform, number | null>>; cheapest: Platform | 'same' | null; gap: number | null; gapPercent: number | null;
  position: 'undercut' | 'winning' | 'parity' | null; result: Outcome;
  chart: string; chartToAdd: boolean; stock: boolean | null; conflicts: number;
  matchedAt: string | null; priceReadAt: string | null; priceOutdated: boolean;
}
export interface BrowseOption { value: string; label: string; count: number; selected: boolean }
export interface BrowseView { value: string; label: string; count: number; filter: Record<string, string> }
export interface BrowsePage {
  total: number; all: number; page: number; pageSize: number; totalPages: number;
  sort: string; sorts: { value: string; label: string }[]; items: BrowseItem[];
  facets: Record<string, BrowseOption[]>;
  ranges: Record<string, { min: number | null; max: number | null }>;
  views: BrowseView[];
}
