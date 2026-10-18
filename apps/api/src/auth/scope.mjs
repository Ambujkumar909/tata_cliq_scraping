/**
 * Row-level security. A user may be limited to some brands and/or some
 * categories (each list empty = all); a product outside it does not exist for
 * them: lists leave it out, and asking for it by id answers "not found", so
 * its existence is not revealed either. The store applies this on every read
 * (store.mjs), so a route added later cannot forget it.
 */
import { currentUser } from './context.mjs';
import { normalizeBrand } from '../lib/normalize.mjs';
import { categoryOf } from '../export/rows.mjs';

export function inScopeOf(user, product) {
  const s = user?.scope;
  if (!product) return false;
  if (!s) return true;
  if (s.brands?.length && !s.brands.some((b) => normalizeBrand(b) === normalizeBrand(product.brand))) return false;
  if (s.categories?.length && !s.categories.includes(categoryOf(product) ?? 'unclassified')) return false;
  return true;
}

/** For the current request; background work (no user) sees everything. */
export const inScope = (product) => inScopeOf(currentUser(), product);
export const scoped = () => Boolean(currentUser()?.scope && (currentUser().scope.brands?.length || currentUser().scope.categories?.length));
