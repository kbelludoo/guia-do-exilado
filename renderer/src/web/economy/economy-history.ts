// Types and pure helpers for the hourly Currency Exchange history (status repo file) and the league start list.
export const DIVINE_ID = 'Metadata/Items/Currency/CurrencyModValues';
export const EXALTED_ID = 'Metadata/Items/Currency/CurrencyAddModToRare';
// The hourly file keeps 12-hour blocks.
export const WEEK_BLOCKS = 14;
export const MONTH_BLOCKS = 60;
export const CHAOS_ID = 'Metadata/Items/Currency/CurrencyRerollRare';

export type Verdict = 'strong' | 'watch' | 'steady' | 'falling' | 'risky';

export interface EcoItem {
  id: string;
  n: string;
  c: string;
  img: string;
  // Price in Exalted now, changes as fractions (0.1 = +10%), units traded per hour and their value in Exalted.
  p: number;
  c24: number | null;
  c7: number | null;
  c30: number | null;
  vh: number;
  vx: number;
  // 60 blocks of 12 h (30 days): price and units per hour.
  s: (number | null)[];
  sv: number[];
  score: number;
  verdict: Verdict;
  conf: number;
  up: number;
  refs: number;
}

export interface EcoPair {
  item: string;
  cur: string;
  buy: number;
  sell: number;
  m: number;
  vh: number;
  vx: number;
  hits: number;
  seen: number;
  conf: number;
}

export interface EcoLoop {
  steps: string[];
  amounts: number[];
  gain: number;
  conf: number;
}

export interface EcoSummary {
  v: number;
  league: string;
  hour: number;
  updated: string;
  div: number | null;
  chaos: number | null;
  items: EcoItem[];
  pairs: EcoPair[];
  loops: EcoLoop[];
}

export interface LeagueStartPer {
  d1: number;
  d7: number;
  chg: number;
  vx: number;
}

export interface LeagueStartItem {
  id: string;
  name: string;
  cat: string;
  img: string;
  per: (LeagueStartPer | null)[];
  avg: number;
  up: number;
  of: number;
  vol: 'low' | 'mid' | 'high';
}

export interface LeagueStartData {
  generated: string;
  days: number;
  // Divine price in Exalted on day 1 and day 7 of each league.
  leagues: { name: string; start: number; div1: number | null; div7: number | null }[];
  items: LeagueStartItem[];
}

export interface LeagueStartOpts {
  mode: 'avg' | 'last';
  dir: 'buy' | 'sell';
  minVol: 'low' | 'mid' | 'high';
}

export interface LeagueStartRow {
  item: LeagueStartItem;
  // Prices in Exalted at each day's Divine rate (averaged over the leagues picked); change measured in Divine.
  d1: number;
  d7: number;
  div1: number | null;
  div7: number | null;
  chg: number;
}

const VOL_RANK = { low: 0, mid: 1, high: 2 } as const;

// "Buy early" = what rose the most; "sell early" = what fell the most.
export function rankLeagueStart(data: Pick<LeagueStartData, 'items' | 'leagues'>, o: LeagueStartOpts): LeagueStartRow[] {
  const rows: LeagueStartRow[] = [];
  const lastIdx = data.leagues.length - 1;
  for (const item of data.items) {
    if (VOL_RANK[item.vol] < VOL_RANK[o.minVol]) continue;
    const idx = item.per.map((x, i) => (x && (o.mode === 'avg' || i === lastIdx) ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    const mean = (f: (i: number) => number | null) => {
      const v = idx.map(f).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    // Geometric mean: one wild league does not decide the order, and the change matches the prices shown.
    const geo = (f: (i: number) => number | null) => {
      const v = idx.map(f).filter((x): x is number => typeof x === 'number' && x > 0);
      return v.length ? Math.exp(v.reduce((a, b) => a + Math.log(b), 0) / v.length) : null;
    };
    const div1 = mean((i) => data.leagues[i]?.div1 ?? null);
    const div7 = mean((i) => data.leagues[i]?.div7 ?? null);
    // Each league's price in Divine, shown back in Exalted at the average rate of that day.
    const inDiv = (i: number, k: 'd1' | 'd7') => {
      const rate = k === 'd1' ? data.leagues[i]?.div1 : data.leagues[i]?.div7;
      return rate ? item.per[i]![k] / rate : null;
    };
    const g1 = div1 ? geo((i) => inDiv(i, 'd1')) : geo((i) => item.per[i]!.d1);
    const g7 = div7 ? geo((i) => inDiv(i, 'd7')) : geo((i) => item.per[i]!.d7);
    const d1 = (g1 ?? 0) * (div1 ?? 1);
    const d7 = (g7 ?? 0) * (div7 ?? 1);
    const fallback = Math.exp(idx.reduce((a, i) => a + Math.log(1 + Math.max(item.per[i]!.chg, -0.99)), 0) / idx.length) - 1;
    const chg = g1 && g7 ? g7 / g1 - 1 : fallback;
    rows.push({ item, d1, d7, div1, div7, chg });
  }
  return rows.sort((a, b) => (o.dir === 'buy' ? b.chg - a.chg : a.chg - b.chg));
}

// Prices worth a Divine or more read better in Divine; the Divine itself stays in Exalted.
export function priceIn(pEx: number, divEx: number | null, id = ''): { value: number; unit: 'ex' | 'div' } {
  if (!divEx || id === DIVINE_ID || pEx < divEx) return { value: pEx, unit: 'ex' };
  return { value: pEx / divEx, unit: 'div' };
}

// The item in the currency its price is shown in. Old blocks use the Divine of their own time: today's rate would bend the whole line.
export function inShownCurrency(it: EcoItem, divine: EcoItem | undefined): EcoItem {
  if (!divine || priceIn(it.p, divine.p, it.id).unit === 'ex') return it;
  const against = (c: number | null, d: number | null): number | null => (c === null || d === null || d <= -1 ? null : (1 + c) / (1 + d) - 1);
  let rate = divine.s.find((v) => !!v) ?? divine.p;
  const s = it.s.map((v, i) => {
    rate = divine.s[i] || rate;
    return v === null ? null : v / rate;
  });
  return { ...it, s, c24: against(it.c24, divine.c24), c7: against(it.c7, divine.c7), c30: against(it.c30, divine.c30) };
}

// Lower case without accents, so "mjolner" finds Mjölner and "essencia" finds Essência.
export const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();

// q = already folded.
export const nameHit = (q: string, names: readonly string[]): boolean => !q || names.some((n) => fold(n).includes(q));

// Prices table: name and base (uniques), in English and in the game language.
export function filterRows<T extends { name: string; base?: string }>(rows: readonly T[], text: string, alias: (name: string) => string): T[] {
  const q = fold(text);
  return rows.filter((r) => nameHit(q, [r.name, alias(r.name), ...(r.base ? [r.base, alias(r.base)] : [])]));
}

// alias = the name in the game language, so the search finds what the table shows.
export function filterItems<T extends { n: string; c: string }>(items: readonly T[], f: { cat: string; text: string }, alias: (name: string) => string = (n) => n): T[] {
  const q = fold(f.text);
  return items.filter((i) => (!f.cat || i.c === f.cat) && nameHit(q, [i.n, alias(i.n)]));
}

// names = English and game-language name of an id.
export function filterPairs<T extends { item: string; vh: number }>(pairs: readonly T[], f: { text: string; minVol: number }, names: (id: string) => readonly string[]): T[] {
  const q = fold(f.text);
  return pairs.filter((p) => p.vh >= f.minVol && nameHit(q, names(p.item)));
}

export function filterLoops(loops: readonly EcoLoop[], text: string, names: (id: string) => readonly string[]): EcoLoop[] {
  const q = fold(text);
  return loops.filter((l) => l.steps.some((id) => nameHit(q, names(id))));
}

const MAIN_IDS: readonly string[] = [DIVINE_ID, EXALTED_ID, CHAOS_ID];

// What tells one loop from another: the stop that is not a main currency.
export const loopItem = (l: EcoLoop): string => l.steps.find((id) => !MAIN_IDS.includes(id)) ?? l.steps[1] ?? '';

export interface LoopStep {
  from: string;
  give: number;
  to: string;
  get: number;
}

export function loopSteps(l: EcoLoop): LoopStep[] {
  return l.steps.slice(1).map((to, i) => ({ from: l.steps[i], give: l.amounts[i], to, get: l.amounts[i + 1] }));
}

// Below this price or this many listings, one odd sale moves the change by hundreds of percent.
const MOVER_MIN_DIV = 0.5;
const MOVER_MIN_LISTINGS = 10;

interface Priced {
  name: string;
  div: number;
  change: number | null;
  listings?: number | null;
  noPrice?: boolean;
}

// What rose, fell and costs the most; a unique listed on two bases shows once, at its highest price.
export function movers<T extends Priced>(rows: readonly T[], count: number): { up: T[]; down: T[]; top: T[] } {
  const seen = new Set<string>();
  const top = rows
    .filter((r) => !r.noPrice)
    .sort((a, b) => b.div - a.div)
    .filter((r) => !seen.has(r.name) && !!seen.add(r.name));
  const steady = top.filter((r) => r.div >= MOVER_MIN_DIV && (r.listings ?? MOVER_MIN_LISTINGS) >= MOVER_MIN_LISTINGS);
  const change = (r: T): number => r.change ?? 0;
  return {
    up: steady.filter((r) => change(r) > 0).sort((a, b) => change(b) - change(a)).slice(0, count),
    down: steady.filter((r) => change(r) < 0).sort((a, b) => change(a) - change(b)).slice(0, count),
    top: top.slice(0, count),
  };
}

// Items without a value always go last, whatever the direction.
export function sortRows<T, K extends keyof T>(rows: T[], key: K, desc: boolean): T[] {
  const val = (r: T) => {
    const v = r[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0);
    return desc ? y - x : x - y;
  });
}

export function pctText(v: number | null | undefined, locale: string): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  // Math.round(-0.03) is -0, which would print as "-0%".
  const n = Math.round(v * 1000) / 10 || 0;
  const digits = Math.abs(n) >= 10 ? 0 : 1;
  const shown = Number(n.toFixed(digits)) || 0;
  return (shown > 0 ? '+' : '') + shown.toLocaleString(locale, { maximumFractionDigits: digits }) + '%';
}

// The file holds the hour that just closed; old data shows its date so it never passes for today's.
export function dataTimeText(hour: number, now: Date, locale: string): string {
  if (!hour) return '';
  const at = new Date((hour + 3600) * 1000);
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  return at.toDateString() === now.toDateString() ? time : `${at.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} ${time}`;
}

// The Action publishes every hour; more than 3 h behind means it stopped or the download is old.
const STALE_HOURS = 3;
export const isStale = (hour: number, now: Date): boolean => !!hour && now.getTime() - (hour + 3600) * 1000 > STALE_HOURS * 3600 * 1000;

const MIN_MS = 60 * 1000;
const HOUR_MIN = 60;
// Up to 2 h it reads better in minutes: the hourly numbers are often 60 to 75 min old.
const MAX_MIN = 120;
const DAY_H = 48;

// Dictionary key and number of "updated X ago".
export function agoKey(at: number, now: number): { key: string; n: number } {
  const min = Math.max(0, Math.floor((now - at) / MIN_MS));
  if (min < 1) return { key: 'eco2.upd.now', n: 0 };
  if (min < MAX_MIN) return { key: 'eco2.upd.min', n: min };
  const hours = Math.floor(min / HOUR_MIN);
  return hours < DAY_H ? { key: 'eco2.upd.hour', n: hours } : { key: 'eco2.upd.day', n: Math.floor(hours / 24) };
}

// The hourly file is published up to 75 min after the last one.
const NEXT_HISTORY_MIN = 75;

// Minutes until the hourly numbers should change; 0 when they are already due.
export function nextHistoryMin(at: number, now: number): number {
  return Math.max(0, Math.ceil(NEXT_HISTORY_MIN - (now - at) / MIN_MS));
}

// SVG path of a price series; a day without data leaves a gap instead of a flat line.
export function gapPath(series: readonly (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  const out: string[] = [];
  let pen = false;
  series.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      pen = false;
      return;
    }
    out.push(`${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`);
    pen = true;
  });
  return out.join(' ');
}

export interface PriceChart {
  line: string;
  area: string;
  bars: { x: number; w: number; h: number }[];
  grid: { y: number; value: number }[];
  dot: { x: number; y: number };
  lo: number;
  hi: number;
  // Blocks without a price at the start, left out of the drawing.
  skipped: number;
}

// One drawing for every price chart of the screen, in a box of 100 x 100.
export function priceChart(series: readonly (number | null)[], volumes: readonly number[] = []): PriceChart | null {
  const skipped = series.findIndex((v) => v !== null);
  const days = skipped < 0 ? [] : series.slice(skipped);
  const known = days.filter((v): v is number => v !== null);
  if (known.length < 2) return null;
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const pad = (hi - lo || Math.abs(hi) * 0.05 || 1) * 0.15;
  const top = hi + pad;
  // A price never goes below zero, so neither does the scale.
  const range = top - (lo >= 0 ? Math.max(0, lo - pad) : lo - pad);
  const x = (i: number): number => (i / (days.length - 1)) * 100;
  const y = (v: number): number => ((top - v) / range) * 100;
  const pts = days.flatMap((v, i) => (v === null ? [] : [{ x: x(i), y: y(v) }]));
  const dot = pts[pts.length - 1];
  const vols = volumes.slice(skipped);
  const vmax = Math.max(...vols, 1);
  const w = 60 / days.length;
  return {
    line: gapPath(days, x, y),
    // The shaded part joins the known days.
    area: `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L')} L${dot.x.toFixed(1)} 100 L${pts[0].x.toFixed(1)} 100 Z`,
    bars: vols.map((v, i) => ({ x: Math.min(Math.max(x(i) - w / 2, 0), 100 - w), w, h: (v / vmax) * 25 })),
    grid: [0, 1, 2, 3].map((g) => ({ y: 8 + g * 28, value: top - (range * (8 + g * 28)) / 100 })),
    dot,
    lo,
    hi,
    skipped,
  };
}
