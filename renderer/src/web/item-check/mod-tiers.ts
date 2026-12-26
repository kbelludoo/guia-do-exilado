// Tier and roll of a modifier line, from the Craft data (PoE2DB). Pure: no Angular.
import type { CraftRow } from '../craft/craft-types';

const RANGE = /\(([+-]?\d+(?:\.\d+)?)[—–-]([+-]?\d+(?:\.\d+)?)\)/g;
const NUM = /[+-]?\d+(?:\.\d+)?/g;

export interface TierStep {
  lvl: number;
  ranges: [number, number][];
}

// steps[0] is T1 (highest level), as in the game.
export interface Ladder {
  key: string;
  steps: TierStep[];
  // How many item classes share this exact ladder.
  classes: number;
}

export interface TierInfo {
  tier: number;
  tiers: number;
  min: number;
  max: number;
  value: number;
  // 0..1 inside the tier; 1 = top of the tier.
  roll: number;
}

export type TierIndex = Map<string, Ladder[]>;

// "+92 to maximum Life" and "+(80—99) to maximum Life" give the same key.
export function lineKey(text: string): string {
  return text
    .replace(RANGE, '#')
    .replace(NUM, '#')
    .replace(/[+-]#/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function lineValues(text: string): number[] {
  return [...text.replace(/[—–]/g, ' ').matchAll(NUM)].map((m) => parseFloat(m[0]));
}

// Every number of the line in text order; a fixed number ("Adds 1 to (4—6)") is a range of one value.
const SLOT = /\(([+-]?\d+(?:\.\d+)?)[—–-]([+-]?\d+(?:\.\d+)?)\)|([+-]?\d+(?:\.\d+)?)/g;

export function slotsOf(line: string): [number, number][] {
  return [...line.matchAll(SLOT)].map((m) => {
    if (m[3] !== undefined) return [parseFloat(m[3]), parseFloat(m[3])];
    const a = parseFloat(m[1]);
    const b = parseFloat(m[2]);
    return [Math.min(a, b), Math.max(a, b)];
  });
}

const signature = (l: Ladder): string => l.key + '|' + JSON.stringify(l.steps.map((s) => s.ranges));

// One ladder per family and line of a modifier; rows of several classes merge when the ladders are the same.
// lang 'pt' keys the lines by the Portuguese game text (screen of a Portuguese client).
export function buildIndex(classes: CraftRow[][], lang: 'en' | 'pt' = 'en'): TierIndex {
  const merged = new Map<string, Ladder>();
  for (const rows of classes) {
    const groups = new Map<string, Map<number, [number, number][]>>();
    for (const r of rows) {
      (lang === 'pt' && r.pt ? r.pt : r.en).split('\n').forEach((line, i) => {
        // Fixed-value tiers ("+3 to Level of all Projectile Skills") count too; a line without numbers has no tier.
        const ranges = slotsOf(line);
        if (!ranges.length) return;
        const key = lineKey(line);
        const g = r.fam + '|' + r.gen + '|' + i + '|' + key;
        const steps = groups.get(g) ?? groups.set(g, new Map()).get(g)!;
        if (!steps.has(r.lvl)) steps.set(r.lvl, ranges);
      });
    }
    const seen = new Set<string>();
    for (const [g, steps] of groups) {
      const key = g.split('|').slice(3).join('|');
      const ladder: Ladder = { key, classes: 1, steps: [...steps].sort((a, b) => b[0] - a[0]).map(([lvl, ranges]) => ({ lvl, ranges })) };
      const sig = signature(ladder);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const prev = merged.get(sig);
      if (prev) prev.classes++;
      else merged.set(sig, ladder);
    }
  }
  const index: TierIndex = new Map();
  for (const l of merged.values()) (index.get(l.key) ?? index.set(l.key, []).get(l.key)!).push(l);
  return index;
}

export const inside = (v: number, [a, b]: [number, number]): boolean => Math.abs(v) >= Math.abs(a) - 1e-9 && Math.abs(v) <= Math.abs(b) + 1e-9;

export function rollOf(value: number, min: number, max: number): number {
  if (max === min) return 1;
  const q = (Math.abs(value) - Math.abs(min)) / (Math.abs(max) - Math.abs(min));
  return Math.max(0, Math.min(1, q));
}

// The highest tier whose ranges hold every value (tiers may overlap).
function tierOfValues(ladder: Ladder, values: number[]): TierInfo | null {
  const vals = values.map(Math.abs);
  for (let i = 0; i < ladder.steps.length; i++) {
    const ranges = ladder.steps[i].ranges;
    if (vals.length !== ranges.length || !ranges.every((r, k) => inside(vals[k], r))) continue;
    const rolls = ranges.flatMap((r, k) => (r[0] !== r[1] ? [rollOf(vals[k], r[0], r[1])] : []));
    const roll = rolls.length ? rolls.reduce((s, x) => s + x, 0) / rolls.length : 1;
    const main = Math.max(0, ranges.findIndex((r) => r[0] !== r[1]));
    return { tier: i + 1, tiers: ladder.steps.length, min: ranges[main][0], max: ranges[main][1], value: vals[main], roll };
  }
  return null;
}

// Several classes may fit: the ladder most classes share wins.
export function lookupLine(index: TierIndex, text: string, key = lineKey(text)): TierInfo | null {
  const values = lineValues(text);
  if (!values.length) return null;
  let best: { info: TierInfo; classes: number } | null = null;
  for (const l of index.get(key) ?? []) {
    const info = tierOfValues(l, values);
    if (info && (!best || l.classes > best.classes)) best = { info, classes: l.classes };
  }
  return best?.info ?? null;
}

// Tier count of the line's ladder that holds this tier (for "T2 of 8").
export function tierCount(index: TierIndex, text: string, tier: number): number | null {
  const fits = (index.get(lineKey(text)) ?? []).filter((l) => l.steps.length >= tier);
  if (!fits.length) return null;
  const values = lineValues(text);
  const exact = fits.find((l) => tierOfValues(l, values)?.tier === tier);
  return (exact ?? fits.sort((a, b) => b.classes - a.classes)[0]).steps.length;
}

// "T1 of 1 tiers" reads wrong: a single tier has its own text (key + '.one').
export const tierCountKey = (key: string, tiers: number | null): string => (tiers === 1 ? key + '.one' : key);

export interface AffixRoom {
  prefixes: number;
  suffixes: number;
  openPrefixes: number;
  openSuffixes: number;
}

export function affixRoom(prefixes: number, suffixes: number, max: number): AffixRoom {
  return { prefixes, suffixes, openPrefixes: Math.max(0, max - prefixes), openSuffixes: Math.max(0, max - suffixes) };
}

// Edit distance, for text read from the screen with a wrong letter here and there.
export function editDistance(a: string, b: string, cap = Infinity): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

const FUZZY_SHARE = 0.12;

// Exact key first, else the closest known line within about one wrong letter in eight.
export function closestKey(index: ReadonlyMap<string, unknown>, key: string): string | null {
  if (index.has(key)) return key;
  if (key.replace(/[^a-z]/g, '').length < 6) return null;
  const cap = Math.floor(key.length * FUZZY_SHARE);
  let best: { k: string; d: number } | null = null;
  for (const k of index.keys()) {
    const d = editDistance(key, k, cap);
    if (d <= cap && (!best || d < best.d)) best = { k, d };
  }
  return best?.k ?? null;
}
