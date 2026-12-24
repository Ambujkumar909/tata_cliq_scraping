/**
 * Why something is missing: one fixed set of codes, each with its plain words.
 *
 * A code is stable, so the screens and other programs can rely on it. What
 * really went wrong (a stack, a status, a host) goes to the server log and
 * nowhere else.
 */
export const REASONS = {
  blocked: 'The shop refused the request',
  shop_unreachable: 'The shop did not answer',
  timeout: 'The shop took too long to answer',
  not_found: 'The product page no longer exists',
  page_not_read: 'The product page could not be read',
  no_product_page: 'The listing has no product page address',
  no_product_id: 'The link has no product number in it',
  not_checked: 'Not checked yet',
  internal_error: 'Something went wrong in PriceLens. Try again',
  several_alike: 'Several listings look the same and have different prices',
  no_match: 'No listing was proven to be this product',
  no_results: 'The shop lists nothing like it',
  color_mismatch: 'Only listings in another colour were found',
  pending_review: 'Waiting for a reviewer',
};

/** Codes that comparisons saved by earlier versions still carry. */
const EARLIER = {
  'akamai-ip-block': 'blocked', browser_session_unavailable: 'page_not_read', no_pdp_payload: 'page_not_read', detail_error: 'page_not_read',
  no_product_code: 'no_product_page', no_product_url: 'no_product_page', deferred: 'not_checked', error: 'shop_unreachable', ambiguous: 'several_alike',
};

/** Any reason, old or raw, as one of the codes above; null stays null. */
export const toReason = (raw) => (raw == null ? null : raw in REASONS ? raw : EARLIER[raw] ?? 'page_not_read');
export const reasonText = (raw) => REASONS[toReason(raw)] ?? null;

/** A failed request as a code. The detail is logged here. */
export function reasonOf(err, what) {
  const code = err?.name === 'AbortError' || err?.name === 'TimeoutError' ? 'timeout'
    : err?.status === 403 || err?.status === 401 || err?.status === 429 ? 'blocked'
    : err?.status === 404 || err?.status === 410 ? 'not_found'
    : 'shop_unreachable';
  console.warn(`[${what}] ${code}: ${err?.message ?? err}`);
  return code;
}
