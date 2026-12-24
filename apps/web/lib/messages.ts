/**
 * Every status, reason and error code the server can send, in the words a
 * reader sees. Screens never print a code or a raw message: they ask here, and
 * anything unknown gets a neutral sentence.
 */

/** How a price comparison with one shop ended. */
const SHOP_STATUS: Record<string, { label: string; detail: string }> = {
  matched: { label: 'Matched', detail: 'The same product was found.' },
  no_match: { label: 'No match', detail: 'Nothing on this shop could be confirmed as the same product.' },
  no_results: { label: 'Not found', detail: 'This shop lists nothing like it.' },
  color_mismatch: { label: 'Other colour only', detail: 'The same style is listed, but not in this colour.' },
  ambiguous: { label: 'Not proven', detail: 'Several near-identical listings have different prices, so none is shown as the match.' },
  blocked: { label: 'Not checked', detail: 'This shop did not answer, so there is no result yet. Refresh to try again.' },
  error: { label: 'Not checked', detail: 'This shop could not be checked. Refresh to try again.' },
  pending_review: { label: 'Waiting for review', detail: 'A close listing was found. Its price is compared once a reviewer confirms it.' },
  not_fully_checked: { label: 'Partly checked', detail: 'This shop did not answer everything, so “no match” cannot be said yet. Refresh to try again.' },
};
const UNKNOWN_STATUS = { label: 'Not available', detail: 'No details are available from this shop.' };
export const shopStatus = (status?: string | null) => (status && SHOP_STATUS[status]) || UNKNOWN_STATUS;

const MATCH_TYPE: Record<string, string> = {
  'DITTO SKU': 'Same product', 'EXACT MATCH': 'Exact match', 'CLOSE MATCH': 'Close match',
  'PARTIAL MATCH': 'Partial match', 'NEEDS REVIEW': 'Waiting for review', 'NO MATCH': 'No match', 'NOT CHECKED': 'Not checked',
};
export const matchTypeLabel = (type?: string | null) => (type && MATCH_TYPE[type.toUpperCase()]) || 'Not graded';

/** Why a shop has no size chart to compare. */
const CHART_REASON: Record<string, string> = {
  no_match: 'no confirmed match for this product',
  no_results: 'nothing similar is listed there',
  ambiguous: 'the match could not be proven',
  color_mismatch: 'only another colour is listed',
  not_published: 'no size chart is published for this product',
  one_size: 'it comes in one size, so there is no chart',
  no_table: 'the chart is a picture, without measurements to compare',
  needs_chart: 'the chart has not been added yet',
  charts_conflict: 'the saved charts disagree, so none is used',
  pending_review: 'the match is waiting for review',
  not_checked: 'the shop could not be checked',
  error: 'the shop could not be checked',
  page_unavailable: 'the chart could not be read this time',
  chart_unreadable: 'the chart could not be read this time',
};
export const chartReason = (reason?: string | null) => (reason && CHART_REASON[reason]) || 'not available';

/** Why an automatic update is waiting. */
export function pauseReason(reason: string, shop: string | null) {
  const name = shop === 'myntra' ? 'Myntra' : shop === 'ajio' ? 'Ajio' : 'A shop';
  return reason === 'blocked' ? `${name} is refusing requests for now.` : `${name} is not answering for now.`;
}

/** What each error code means to the person who meets it. Codes whose own message carries a detail (a limit, a time) keep it. */
const ERRORS: Record<string, string> = {
  unauthorized: 'Please sign in to continue.',
  unauthenticated: 'Please sign in to continue.',
  forbidden: 'Your role does not include this. Ask an admin if you need it.',
  password_change_required: 'Set a new password to continue.',
  cross_site: 'This request did not come from PriceLens, so it was refused.',
  invalid_credentials: 'Email or password is incorrect.',
  locked: 'Sign-in is paused after too many tries. Try again later, or ask an admin.',
  item_not_found: 'Someone has already answered this.',
  bad_answer: 'Choose one of the listed answers.',
  answer_failed: 'Your answer could not be saved. Please try again.',
  disabled: 'This account is disabled. Ask an admin to restore it.',
  missing: 'Enter your email and password.',
  too_many: 'Too many attempts. Wait 15 minutes, then try again.',
  challenge_expired: 'That sign-in expired. Enter your password again.',
  bad_code: 'That code is not right. Codes change every 30 seconds.',
  bad_setup_code: 'That setup code is not right. Check the code and try again.',
  already_set_up: 'This workspace already has an owner. Sign in instead.',
  already_on: 'Two-step verification is already on.',
  not_enrolling: 'Start setting up two-step verification first.',
  not_confirmed: 'Enter your password and a current code to turn this off.',
  link_expired: 'This link has expired or was already used. Ask an admin for a new one.',
  weak_password: 'Choose a stronger password.',
  same_password: 'Choose a password you have not used here.',
  wrong_password: 'Your current password is not right.',
  session_not_found: 'That device is already signed out.',
  missing_url: 'Paste a Tata CLiQ product link first.',
  invalid_url: 'That is not a Tata CLiQ product link. Open the product on tatacliq.com and copy its address.',
  product_not_found: 'Tata CLiQ has no product at that link. Check that the page still opens.',
  not_found: 'That item could not be found.',
  internal_error: 'Something went wrong. Please try again.',
  bad_request: 'That request could not be read. Please try again.',
  listing_not_found: 'That listing could not be found.',
  bad_listing_url: 'Paste the address of a Myntra or Ajio product page.',
  bad_sizes: 'Those sizes could not be read. Check them and try again.',
  pair_not_found: 'This pair is no longer waiting for review.',
  verdict_failed: 'Your decision was not saved. Please try again.',
  empty_upload: 'No file was received. Choose the file again.',
  unsupported_format: 'Upload an .xlsx, .xlsm or .csv file.',
  unreadable_file: 'That spreadsheet could not be opened. Save it again as .xlsx and retry.',
  no_links_found: 'No Tata CLiQ product links were found in that file.',
  too_many_rows: 'That sheet has more products than one import allows. Split it and import the parts.',
  job_not_found: 'That import could not be found.',
  nothing_to_export: 'This import has no results to download yet.',
  no_rows: 'No saved comparisons match these filters.',
  chart_not_readable: 'That size chart could not be read. Check the table and paste it again.',
  unknown_listing: 'This listing has not been matched yet. Add its brand, gender and category.',
  chart_not_found: 'That size chart was already removed.',
  bad_kind: 'Choose whether the file comes from a brand or a data supplier.',
  source_missing: 'Add the supplier’s name. It is shown beside every value from the file.',
  nothing_to_save: 'No row in this file can be saved. The reasons are listed below.',
  file_not_found: 'That file was already removed.',
  columns_not_found: 'No heading row was found in that file. Start from the blank form and fill it in.',
  columns_unclear: 'Two columns in that file could mean the same thing. Remove or rename one of them.',
  read_time_missing: 'The file needs a “Read at” column with the date and time each row was read from Ajio.',
};
const KEEPS_DETAIL = new Set(['locked', 'weak_password', 'too_many_rows', 'bad_code', 'too_many', 'not_confirmed', 'bad_listing_url', 'chart_not_readable', 'listing_not_found', 'columns_not_found', 'columns_unclear', 'read_time_missing']);

const BY_STATUS: Record<number, string> = {
  401: ERRORS.unauthenticated, 403: ERRORS.forbidden, 404: 'That item could not be found.',
  409: 'That was already changed. Reload the page and try again.', 413: 'That file is too large.',
  429: 'Too many requests at once. Wait a minute, then try again.',
};
export const OFFLINE = 'PriceLens could not be reached. Check your connection and try again.';
const FALLBACK = 'That could not be completed. Please try again.';

/**
 * Whether a sentence is fit to show as it stands. Refuses codes, exception
 * text, addresses and anything about how the data is collected.
 */
export function presentable(text?: string | null): text is string {
  if (!text || text.length > 320 || !/[a-z]/i.test(text)) return false;
  return !/\b[a-z]+_[a-z_]+\b|\bE[A-Z]{4,}\b|\b\w*(Error|Exception)\b|\bat \S+ ?\(|\bundefined\b|\bnull\b|\bNaN\b|\[object|[{}<>]|https?:\/\/|\bAPI\b|\bHTTP\b|\bstatus \d{3}\b|akamai|proxy|scrap|crawl|\bbot\b|headless|cookie|stack trace|localhost|gateway|\bcache/i.test(text);
}
/** The text if it is fit to show, otherwise the given neutral sentence. */
export const plain = (text: string | null | undefined, fallback: string) => (presentable(text) ? text : fallback);

export function errorText(code?: string | null, status?: number | null, serverMessage?: string | null): string {
  if (code && ERRORS[code]) return KEEPS_DETAIL.has(code) ? plain(serverMessage, ERRORS[code]) : ERRORS[code];
  // A refusal the server worded for a person ("An account with this email already exists"). Its own failures never are.
  if (status && status >= 400 && status < 500 && status !== 401 && presentable(serverMessage)) return serverMessage;
  return (status && BY_STATUS[status]) || FALLBACK;
}

/** An error whose message was written to be read. */
export class ReaderError extends Error {}
/** For a caught value of any kind: only a ReaderError speaks for itself. */
export const errorFrom = (e: unknown, fallback = FALLBACK) => (e instanceof ReaderError ? e.message : fallback);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const FIELD: Record<string, string> = { washCare: 'wash care', countryOfOrigin: 'country of origin' };

/** One finding from the matching report. Reports saved by earlier versions carry shorthand; it is spelled out here. */
export function finding(text: string): string | null {
  const t = text
    .replace(/\s*\((?:Δ|delta)\s*e\s*[\d.]+\)/i, '')
    .replace(/^Colou?r verified from image$/i, 'Colour confirmed from the photos')
    .replace(/^Image colou?r differs$/i, 'The colour looks different in the photos')
    .replace(/^Descriptions diverge$/i, 'The descriptions differ')
    .replace(/^MRP differs materially$/i, 'The MRP is clearly different')
    .replace(/^(washCare|countryOfOrigin)\b/, (m) => FIELD[m])
    .replace(/\bthe exact SKU cannot be proven from public data\. Verify manually\.?/i, 'so none is shown as the match. Please check them by hand.')
    .replace(/\s+—\s+so none/, ', so none')
    .replace(/\bon this SKU\b/gi, 'on this product').replace(/\bSKU\b/g, 'product')
    .replace(/^No competitor listing cleared the matching gates for this product\.?/i, 'No listing on Myntra or Ajio could be confirmed as the same product.')
    .replace(/\s+—\s+/g, ': ')
    .trim();
  return presentable(t) ? cap(t) : null;
}
export const findings = (items?: string[] | null) => (items ?? []).map(finding).filter((x): x is string => Boolean(x));

/** Row names in the comparison report that need plainer words. */
const ROW_LABEL: Record<string, string> = {
  Color: 'Colour', 'Discount %': 'Discount', 'Offer / Coupon': 'Offer or coupon', 'Neck / Collar': 'Neck or collar',
  'Bullet Points / Highlights': 'Highlights', 'Specifications Listed': 'Specifications listed', 'Selling Price': 'Selling price',
  'Return Policy': 'Returns', 'Country of Origin': 'Country of origin', 'Sizes Available': 'Sizes available', 'Wash Care': 'Wash care',
  'Fabric Composition': 'Fabric', 'Image Count': 'Photos', 'Ratings Count': 'Ratings', 'Reviews Count': 'Reviews', 'Video Available': 'Video',
  'Description Length': 'Description length', 'Title Similarity': 'Title', 'Description Similarity': 'Description',
  'Attribute Match': 'Specifications', 'Image Similarity': 'Photos', 'Overall Similarity': 'Overall', 'Product Name': 'Name',
};
export const rowLabel = (label: string) => ROW_LABEL[label] ?? label;

const ACTIONS: Record<string, string> = {
  'auth.setup': 'Created the workspace', 'auth.seed': 'Created the first owner', 'auth.login': 'Signed in', 'auth.logout': 'Signed out',
  'auth.mfa': 'Entered a two-step code', 'auth.mfa.enable': 'Turned on two-step', 'auth.mfa.disable': 'Turned off two-step',
  'auth.password.change': 'Changed password', 'auth.password.reset': 'Set a password from a link', 'auth.session.revoke': 'Signed out a device',
  'auth.session.revoke_all': 'Signed out other devices', 'user.create': 'Invited a user', 'user.update': 'Changed a user',
  'user.reset_link': 'Created a reset link', 'user.unlock': 'Unlocked an account', 'user.sessions.revoke': 'Signed a user out everywhere',
  'access.denied': 'Was refused access', 'audit.verify': 'Checked the audit log', 'review.decide': 'Decided a review pair',
  'export.run': 'Downloaded data', 'import.run': 'Ran an import', 'catalog.compare': 'Compared a product', 'system.run': 'Ran a system task',
};
export const actionLabel = (action: string) => ACTIONS[action] ?? 'Other activity';

const DETAIL: Record<string, string> = {
  ok: 'Complete and unaltered', entries: 'Entries checked', lastAt: 'Latest entry', mfa: 'Two-step code', remember: 'Kept signed in',
  filename: 'File', platform: 'Shop', verdict: 'Decision', cliqId: 'Product', url: 'Link', browser: 'Browser', entry: 'Entry', at: 'Time',
  permission: 'Permission needed', role: 'Role', email: 'Email', name: 'Name', scope: 'Can see', reason: 'Reason', status: 'Result code', route: 'Request',
};
export const detailLabel = (key: string) => DETAIL[key] ?? cap(key.replace(/([A-Z])/g, ' $1').replace(/[_.]/g, ' ').toLowerCase().trim());

/** Product kinds as the server names them. */
const CATEGORY: Record<string, string> = { tshirt: 'T-shirt', sweatshirt: 'Sweatshirt or hoodie', jacket: 'Jacket', shoes: 'Shoes', kurta: 'Kurta' };
export const categoryLabel = (key?: string | null) => (key ? CATEGORY[key] ?? cap(key.replace(/[_-]+/g, ' ')) : null);
/** "Women, dress, A-line fit": what a shared size chart belongs to. */
export const chartFor = (c: { gender: string | null; category: string | null; fit: string | null }) => [
  c.gender && c.gender !== '-' ? cap(c.gender) : null, categoryLabel(c.category), c.fit ? `${c.fit} fit` : null,
].filter(Boolean).map((x, i) => (i && x !== 'T-shirt' ? String(x).charAt(0).toLowerCase() + String(x).slice(1) : x)).join(', ');
