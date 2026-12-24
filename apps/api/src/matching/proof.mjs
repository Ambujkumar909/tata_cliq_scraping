/**
 * What counts as a match, in one place.
 *
 * Only a PROVEN pair is a match and a price: one the photo rules verified, or
 * one a reviewer confirmed. A pair waiting for a reviewer is a look-alike until
 * someone says otherwise, and a pair the photo check could not run on is not
 * proven either. Every screen, count and file asks here, so none of them can
 * disagree with another.
 */
const PROVEN = new Set(['verified', 'human']);
export const isProven = (m) => m?.status === 'matched' && PROVEN.has(m.verification?.level);
/** Found, but not proven: it is waiting for a person. */
export const needsReview = (m) => m?.status === 'matched' && !isProven(m);
/** The shop could not be asked, or could not be asked everything. No finding about the product. */
export const notChecked = (m) => m?.status === 'blocked' || m?.status === 'error'
  || (m?.status !== 'matched' && Boolean(m?.searchIncomplete || m?.timing?.sweepIncomplete));

/**
 * One product's result across the shops asked: matched, review, not_checked or
 * no_match. "Not checked" outranks "no match", because a product is only not
 * sold there once every shop has answered.
 */
export function outcomeOf(competitors) {
  const all = Object.values(competitors || {});
  if (all.some(isProven)) return 'matched';
  if (all.some(needsReview)) return 'review';
  if (!all.length || all.some(notChecked)) return 'not_checked';
  return 'no_match';
}
