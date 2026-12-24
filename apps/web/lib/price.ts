import type { CompetitorMatch, Outcome, Platform } from './types';
import { inr } from './format';

export const SHOPS: Platform[] = ['tatacliq', 'myntra', 'ajio'];
export const SHOP: Record<Platform, { name: string; short: string; letter: string }> = {
  tatacliq: { name: 'Tata CLiQ', short: 'CLiQ', letter: 'C' },
  myntra: { name: 'Myntra', short: 'Myntra', letter: 'M' },
  ajio: { name: 'Ajio', short: 'Ajio', letter: 'A' },
};
export type Prices = Partial<Record<Platform, number | null>>;

export interface Verdict {
  /** 'none': no confirmed rival price, which is not the same as winning. */
  kind: 'lose' | 'win' | 'tie' | 'none';
  rival: Platform | null;
  gap: number;
  /** A few words for a card. */
  short: string;
  /** A sentence for a headline. */
  long: string;
}

/** Why there is no rival price. "Not checked" and "no match" are different facts. */
const NO_PRICE: Record<Outcome, [string, string]> = {
  matched: ['No price to compare', 'The matching listing shows no price'],
  review: ['Waiting for review', 'A possible match is waiting for review'],
  no_match: ['No match found', 'Not found on Myntra or Ajio'],
  not_checked: ['Not checked yet', 'Myntra and Ajio have not been fully checked'],
};
export const isProven = (m?: CompetitorMatch | null) => m?.status === 'matched' && ['verified', 'human'].includes(m.verification?.level ?? '');
/** What a match rests on. The saved score says how alike two texts are, not how sure the match is, so it is never shown. */
export function proofOf(m: CompetitorMatch): string | null {
  if (!isProven(m)) return null;
  if (m.verification?.level === 'human') return 'Confirmed by a reviewer';
  return ['same_photo', 'shared_photos', 'gate_rescue_same_photo'].includes(m.verification?.via ?? '') ? 'Same photos on both sites' : 'Same garment in the photos';
}
/** One shop's result as a status key for lib/messages. */
export function shopState(m: CompetitorMatch): string {
  if (m.status === 'matched') return isProven(m) ? 'matched' : 'pending_review';
  return m.searchIncomplete || m.timing?.sweepIncomplete ? 'not_fully_checked' : m.status;
}

/** Tata CLiQ against the lowest confirmed rival price. */
export function verdictOf(prices: Prices | null | undefined, outcome: Outcome = 'no_match'): Verdict {
  const own = prices?.tatacliq;
  const rivals = (['myntra', 'ajio'] as Platform[]).filter((k) => typeof prices?.[k] === 'number');
  if (typeof own !== 'number' || !rivals.length) return { kind: 'none', rival: null, gap: 0, short: NO_PRICE[outcome][0], long: NO_PRICE[outcome][1] };
  const rival = rivals.reduce((a, b) => (prices![b]! < prices![a]! ? b : a));
  const gap = Math.round(own - prices![rival]!);
  const name = SHOP[rival].name;
  if (gap > 0) return { kind: 'lose', rival, gap, short: `${name} ${inr(gap)} lower`, long: `${name} sells it for ${inr(gap)} less` };
  if (gap < 0) return { kind: 'win', rival, gap: -gap, short: `Lowest by ${inr(-gap)}`, long: `Tata CLiQ is lowest by ${inr(-gap)}` };
  return { kind: 'tie', rival, gap: 0, short: `Level with ${name}`, long: `Level with ${name} at ${inr(own)}` };
}

export interface Placed { shop: Platform; price: number; /** True place on the rail, 0 to 100. */ at: number; /** Where its tag hangs, moved only to avoid overlap. */ hang: number }

/** Places each price on a rail from the lowest to the highest, keeping tags at least `gap` percent apart. */
export function placeOnRail(prices: Prices, gap: number): Placed[] {
  const list = SHOPS.filter((s) => typeof prices[s] === 'number').map((shop) => ({ shop, price: prices[shop]! })).sort((a, b) => a.price - b.price);
  if (!list.length) return [];
  const lo = list[0].price, hi = list[list.length - 1].price;
  const out = list.map((p) => ({ ...p, at: hi === lo ? 50 : ((p.price - lo) / (hi - lo)) * 100, hang: 0 }));
  if (hi === lo) out.forEach((p, i) => { p.hang = 50 + (i - (out.length - 1) / 2) * gap; });
  else {
    out.forEach((p, i) => { p.hang = i ? Math.max(p.at, out[i - 1].hang + gap) : p.at; });
    for (let i = out.length - 1; i >= 0; i--) out[i].hang = Math.min(out[i].hang, i === out.length - 1 ? 100 : out[i + 1].hang - gap);
  }
  return out;
}
