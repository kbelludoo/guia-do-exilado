// Estimated value from the listings of the search on screen. Pure: no Angular; nothing is sent anywhere.
import type { ListingRow } from './price.models';

const SAMPLE = 10;
// A lone listing under half the next price is bait or a mistake.
const BAIT = 0.5;
const MAX_BAIT = 2;
const MIN_AFTER_BAIT = 3;
const HIGH = { listings: 8, total: 20, spread: 2 };
const MID = { listings: 4, spread: 4 };

// few = too few listings; spread = enough of them, with prices far apart.
export type EstimateLevel = 'high' | 'mid' | 'few' | 'spread';

// In Divine Orbs. n = sellers behind it.
export interface PriceEstimate {
  low: number;
  mid: number;
  high: number;
  n: number;
  level: EstimateLevel;
}

type Row = Pick<ListingRow, 'account' | 'div' | 'mine' | 'gone'>;

// Cheapest price of each other seller, lowest first, without bait.
function samplePrices(rows: readonly Row[]): number[] {
  const bySeller = new Map<string, number>();
  for (const r of rows) {
    if (r.mine || r.gone || r.div === null || !(r.div > 0)) continue;
    bySeller.set(r.account, Math.min(r.div, bySeller.get(r.account) ?? Infinity));
  }
  const prices = [...bySeller.values()].sort((a, b) => a - b);
  let skip = 0;
  while (skip < MAX_BAIT && prices.length - skip > MIN_AFTER_BAIT && prices[skip] < BAIT * prices[skip + 1]) skip++;
  return prices.slice(skip, skip + SAMPLE);
}

function levelOf(n: number, total: number, spread: number): EstimateLevel {
  if (n < MID.listings) return 'few';
  if (n >= HIGH.listings && total >= HIGH.total && spread <= HIGH.spread) return 'high';
  return spread <= MID.spread ? 'mid' : 'spread';
}

// Listings in a currency without a known value could be the cheapest ones: too many and there is no safe estimate.
function mostlyUnpriced(rows: readonly Row[]): boolean {
  const others = rows.filter((r) => !r.mine && !r.gone);
  return others.filter((r) => r.div === null).length * 2 > others.length;
}

// From 4 sellers on, high leaves the dearest quarter out: those are the ones that do not sell.
export function estimatePrice(rows: readonly Row[], total: number): PriceEstimate | null {
  if (mostlyUnpriced(rows)) return null;
  const prices = samplePrices(rows);
  const n = prices.length;
  if (!n) return null;
  const low = prices[0];
  const high = prices[n < MID.listings ? n - 1 : Math.floor((n - 1) * 0.75)];
  return { low, mid: prices[(n - 1) >> 1], high, n, level: levelOf(n, total, high / low) };
}
