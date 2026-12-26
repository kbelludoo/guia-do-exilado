// Trade site searches for the by-name and gamble tabs; the site opens with the search in the address (no request from the app).
import { exchangeSiteUrl } from '../price-check/trade/pathofexile-bulk';
import { searchSiteUrl } from '../price-check/trade/pathofexile-trade';
import { fold } from './economy-history';

export interface TradeSearch {
  query: Record<string, unknown>;
  sort: { price: 'asc' };
}

// Without a base: every version of the unique.
export function uniqueSearch(name: string, base: string): TradeSearch {
  return {
    query: { status: { option: 'online' }, name, ...(base ? { type: base } : {}), stats: [{ type: 'and', filters: [] }], filters: { type_filters: { filters: { rarity: { option: 'unique' } } } } },
    sort: { price: 'asc' },
  };
}

// poe.ninja has prices for a base the site does not list with that unique, and the site refuses the pair.
// siteUniques = uniques the site lists on that base; null while its lists are not here.
export function siteBase(name: string, base: string, siteUniques: readonly string[] | null): string {
  return !siteUniques || siteUniques.some((n) => fold(n) === fold(name)) ? base : '';
}

// Plain white base: what Orb of Chance is used on.
export function baseSearch(base: string): TradeSearch {
  return {
    query: { status: { option: 'online' }, type: base, stats: [{ type: 'and', filters: [] }], filters: { type_filters: { filters: { rarity: { option: 'normal' } } } } },
    sort: { price: 'asc' },
  };
}

// Items the exchange page does not list, found by their own name.
export function typeSearch(type: string): TradeSearch {
  return { query: { status: { option: 'online' }, type, stats: [{ type: 'and', filters: [] }] }, sort: { price: 'asc' } };
}

// Lineage gems are priced by poe.ninja but left the site's exchange list: there the exchange page opens empty, with an error.
export function onExchange(id: string, kind: string, siteIds: ReadonlySet<string>): boolean {
  return siteIds.size ? siteIds.has(id) : kind !== 'LineageSupportGems';
}

export const searchUrl = (league: string, body: TradeSearch): string => searchSiteUrl(league, '', body);

// Currency Exchange items open on the exchange page, paid in Exalted (Divine for the Exalted itself).
export const exchangeUrl = (league: string, id: string): string => exchangeSiteUrl(league, id, id === 'exalted' ? 'divine' : 'exalted', 'online');

export interface GambleRow {
  base: string;
  uniques: { name: string; div: number | null; icon: string }[];
  best: number;
}

// Bases whose unique (any of them) has a price, the dearest first.
export function gambleRows(catalog: { name: string; base: string }[], price: (name: string, base: string) => { div: number; icon: string } | null): GambleRow[] {
  const byBase = new Map<string, GambleRow>();
  for (const u of catalog) {
    if (!u?.name || !u.base) continue;
    const row = byBase.get(u.base) ?? { base: u.base, uniques: [], best: 0 };
    if (row.uniques.some((x) => x.name === u.name)) continue;
    const p = price(u.name, u.base);
    row.uniques.push({ name: u.name, div: p?.div ?? null, icon: p?.icon ?? '' });
    row.best = Math.max(row.best, p?.div ?? 0);
    byBase.set(u.base, row);
  }
  return [...byBase.values()]
    .filter((r) => r.best > 0)
    .map((r) => ({ ...r, uniques: [...r.uniques].sort((a, b) => (b.div ?? 0) - (a.div ?? 0)) }))
    .sort((a, b) => b.best - a.best);
}

// Chance on a white base never gives the Runemastered/Runeforged version, so those prices do not count.
const SPECIAL_BASE = /^(Runemastered|Runeforged) /i;

// Price of a unique for one base: that exact base, else the cheapest ordinary one (null when only special versions are priced).
export function uniquePrice<T extends { div: number; base: string }>(list: T[], base: string): T | null {
  const exact = list.find((x) => x.base === base);
  if (exact) return exact;
  const plain = list.filter((x) => !SPECIAL_BASE.test(x.base)).sort((a, b) => a.div - b.div);
  return plain[0] ?? null;
}

// Uniques the catalog has no base for (e.g. Mjolner) take it from poe.ninja, without the Runemastered prefix.
export function fillBases(catalog: { name: string; base: string }[], rows: { name: string; base?: string }[]): { name: string; base: string }[] {
  const byName = new Map<string, { name: string; base: string }>();
  for (const r of rows) if (r.base && !byName.has(fold(r.name))) byName.set(fold(r.name), { name: r.name, base: r.base.replace(SPECIAL_BASE, '') });
  return catalog.map((u) => (u?.base ? u : (byName.get(fold(u?.name ?? '')) ?? u)));
}

// Price box of the live search: no thousands separator, so "1581" never comes back as 1.581.
export function amountText(n: number, locale: string): string {
  return n.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 2 });
}

// Reads what the player typed in their language; a separator followed by groups of 3 digits is a thousands separator.
export function parseAmount(text: string, locale: string): number {
  const decimal = (1.5).toLocaleString(locale).charAt(1);
  const group = decimal === ',' ? '.' : ',';
  let t = text.replace(/[\s\u00a0\u202f]/g, '');
  const grouped = new RegExp(`^\\d{1,3}(\\${group}\\d{3})+(\\${decimal}\\d+)?$`);
  if (grouped.test(t)) t = t.split(group).join('');
  t = t.replace(',', '.');
  return /^\d*\.?\d+$/.test(t) ? Number(t) : Number.NaN;
}

export interface ListingPrice {
  amount: number;
  currency: string;
}

// The search asks for sort price asc, which the site ranks across currencies by their worth; comparing raw amounts
// would call 2 chaos cheaper than 1 exalted. So the first listing that has a price is the cheapest one.
export function firstPricedListing(results: unknown[]): ListingPrice | null {
  for (const r of results) {
    const p = (r as { listing?: { price?: { amount?: unknown; currency?: unknown } } } | null)?.listing?.price;
    if (p && typeof p.amount === 'number' && p.amount > 0 && typeof p.currency === 'string') return { amount: p.amount, currency: p.currency };
  }
  return null;
}

// Trade listing ids of the common currencies: official name and the picture shipped with the app.
const TRADE_CURRENCIES: Readonly<Record<string, string>> = {
  divine: 'Divine Orb',
  exalted: 'Exalted Orb',
  chaos: 'Chaos Orb',
  alch: 'Orb of Alchemy',
  aug: 'Orb of Augmentation',
  transmute: 'Orb of Transmutation',
  regal: 'Regal Orb',
  vaal: 'Vaal Orb',
  annul: 'Orb of Annulment',
  chance: 'Orb of Chance',
  mirror: 'Mirror of Kalandra',
  wisdom: 'Scroll of Wisdom',
  artificers: "Artificer's Orb",
  bauble: "Glassblower's Bauble",
  gcp: "Gemcutter's Prism",
  scrap: "Armourer's Scrap",
  whetstone: "Blacksmith's Whetstone",
  etcher: "Arcanist's Etcher",
};
// Currency Exchange ids (history file) of the three reference orbs.
const EXCHANGE_CURRENCIES: Readonly<Record<string, string>> = {
  'Metadata/Items/Currency/CurrencyModValues': 'divine',
  'Metadata/Items/Currency/CurrencyAddModToRare': 'exalted',
  'Metadata/Items/Currency/CurrencyRerollRare': 'chaos',
};

// lookup = IconsService.get (official name -> local file, '' when missing). name is '' for an unknown id.
export function currencyPicture(id: string, lookup: (name: string) => string): { icon: string; name: string } {
  const key = Object.hasOwn(EXCHANGE_CURRENCIES, id) ? EXCHANGE_CURRENCIES[id] : id.trim().toLowerCase();
  const name = Object.hasOwn(TRADE_CURRENCIES, key) ? TRADE_CURRENCIES[key] : '';
  if (!name) return { icon: '', name: '' };
  return { icon: lookup(name) || `icons/ninja/currency-${key}.png`, name };
}
