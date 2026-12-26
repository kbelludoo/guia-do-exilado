import type { PobTraderResultItem } from '../background/bridge';
import type { SortMode } from './pob-upgrade.store';

export const SORT_MODES: readonly SortMode[] = ['statValue', 'statValuePrice', 'price', 'dps', 'ehp', 'weight'];

// PoB2's "value for money": a small penalty per order of magnitude of the price in Divine.
const forTheMoney = (x: PobTraderResultItem): number =>
  x.price_div && x.price_div > 0 ? x.stat_value - 0.1 * Math.log10(Math.max(x.price_div, 1e-4)) : x.stat_value - 10;

type Order = (a: PobTraderResultItem, b: PobTraderResultItem) => number;
const best: Order = (a, b) => b.stat_value - a.stat_value;
const ORDER: Record<Exclude<SortMode, 'weight'>, Order> = {
  statValue: best,
  statValuePrice: (a, b) => forTheMoney(b) - forTheMoney(a),
  price: (a, b) => (a.price_div ?? Infinity) - (b.price_div ?? Infinity) || best(a, b),
  dps: (a, b) => b.dps_pct - a.dps_pct || best(a, b),
  ehp: (a, b) => b.ehp_pct - a.ehp_pct || best(a, b),
};

export const cannotWear = (x: PobTraderResultItem): boolean => !!x.wear_warnings?.length;

// 'weight' = the site's own order; in the others, what the character cannot wear goes last.
export function sortListings(items: readonly PobTraderResultItem[], mode: SortMode): PobTraderResultItem[] {
  if (mode === 'weight') return [...items];
  return [...items].sort((a, b) => Number(cannotWear(a)) - Number(cannotWear(b)) || ORDER[mode](a, b));
}
