// Pure (scripts/test-trade-requests.mjs).

// Trade site short ids -> official names, as the app's icon list knows them.
const TRADE_IDS: Readonly<Record<string, string>> = {
  divine: 'divine orb',
  exalted: 'exalted orb',
  chaos: 'chaos orb',
  alch: 'orb of alchemy',
  aug: 'orb of augmentation',
  transmute: 'orb of transmutation',
  regal: 'regal orb',
  vaal: 'vaal orb',
  annul: 'orb of annulment',
  chance: 'orb of chance',
  mirror: 'mirror of kalandra',
  wisdom: 'scroll of wisdom',
  artificers: "artificer's orb",
  bauble: "glassblower's bauble",
  gcp: "gemcutter's prism",
  scrap: "armourer's scrap",
  whetstone: "blacksmith's whetstone",
  etcher: "arcanist's etcher",
};
// Ids that already have a file in icons/ninja, used when the name list has not loaded.
const FILE_IDS = new Set(['divine', 'exalted', 'chaos', 'alch', 'aug', 'transmute', 'regal', 'vaal', 'annul', 'chance', 'mirror', 'wisdom', 'artificers', 'bauble', 'gcp', 'scrap', 'whetstone', 'etcher']);

// lookup = IconsService.get (official name -> local file, '' when missing).
export function currencyIcon(currency: string, lookup: (name: string) => string): string {
  const c = currency.trim().toLowerCase();
  if (!c) return '';
  const id = c.replace(/ orb$/, '');
  return lookup(c) || lookup(TRADE_IDS[c] ?? '') || lookup(c + ' orb') || (FILE_IDS.has(c) ? `icons/ninja/currency-${c}.png` : FILE_IDS.has(id) ? `icons/ninja/currency-${id}.png` : '');
}

// i18n key and minutes for "now" / "N min" / "N h".
export function ageLabel(at: number, now: number): { key: string; n: number } {
  const min = Math.max(0, Math.floor((now - at) / 60_000));
  if (min < 1) return { key: 'treq.age.now', n: 0 };
  if (min < 60) return { key: 'treq.age.min', n: min };
  return { key: 'treq.age.h', n: Math.floor(min / 60) };
}

// "Grim Reach, Warmonger Bow" -> ['Grim Reach', 'Warmonger Bow'] (same split as main/src/trade/request-item.cjs).
export function splitTitle(item: string): string[] {
  const i = item.lastIndexOf(', ');
  return i > 0 ? [item.slice(0, i).trim(), item.slice(i + 2).trim()] : [item.trim()];
}

// "40 Exalted Orb" -> "Exalted Orb".
export function bulkName(item: string): string {
  return item.replace(/^\s*[\d.,]+\s*x?\s+/i, '').trim();
}

// English -> Portuguese list turned around, in lower case.
export function byPortuguese(names: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map(Object.entries(names).map(([en, pt]) => [pt.toLowerCase(), en]));
}

// A magic item's name carries its base inside ("Arco Belicista Cruel"): the longest one wins.
export function englishBase(name: string, bases: ReadonlyMap<string, string>): string {
  const text = name.toLowerCase();
  let best = bases.has(text) ? text : '';
  if (!best) for (const pt of bases.keys()) if (pt.length > best.length && ` ${text} `.includes(` ${pt} `)) best = pt;
  return bases.get(best) ?? name;
}

// The row showing its buttons: under the mouse, else the last one used, else the newest.
export function openRow(ids: readonly string[], over: string, used: string): string {
  if (ids.includes(over)) return over;
  return ids.includes(used) ? used : (ids[0] ?? '');
}
