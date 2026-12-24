/**
 * How old a price is, and when it stops being today's.
 *
 * Every price carries the time it was READ from its shop, which is not the
 * time the comparison was made: a search answer is reused for some hours.
 */
import { config } from '../config.mjs';

const hoursSince = (at, now = Date.now()) => {
  const t = Date.parse(at ?? '');
  return Number.isFinite(t) ? Math.max(0, (now - t) / 3600_000) : null;
};
/**
 * { priceAt, priceAgeHours, priceOutdated } for a price. Saved before prices
 * carried a time: `fallbackAt` (when the comparison was made) is the latest it
 * can have been read. A price of unknown age is out of date, never current.
 */
export function priceFreshness(price, at, fallbackAt = null) {
  if (price == null) return { priceAt: null, priceAgeHours: null, priceOutdated: false };
  const when = at ?? fallbackAt ?? null;
  const age = hoursSince(when);
  return { priceAt: when, priceAgeHours: age == null ? null : Math.round(age * 10) / 10, priceOutdated: age == null || age >= config.priceMaxAgeHours };
}
