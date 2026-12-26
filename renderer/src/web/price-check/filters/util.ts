import type { NumFilter } from './interfaces';
import type { ItemMod, ModPart } from '../../../parser/item-parser';

export function lineText(parts: ModPart[]): string {
  return parts.map((p) => p.text ?? p.shown ?? '').join('');
}

export function typesFor(mod: ItemMod, itemClass = ''): string[] {
  // Like EE2: relic explicits are "sanctum" mods on the trade site.
  if (itemClass === 'Relics' && !mod.origin && ['prefix', 'suffix', 'unique', 'explicit'].includes(mod.kind)) return ['sanctum'];
  if (mod.origin === 'fractured') return ['fractured', 'explicit'];
  if (mod.origin === 'crafted') return ['crafted', 'explicit'];
  if (mod.origin === 'desecrated' || mod.kind === 'desecrated') return ['desecrated', 'explicit'];
  if (mod.kind === 'implicit') return ['implicit', 'explicit'];
  if (mod.kind === 'rune') return ['rune', 'implicit'];
  if (mod.kind === 'enchant') return ['enchant'];
  return ['explicit', 'fractured', 'crafted', 'desecrated'];
}

export function value(values: number[]): number | null {
  if (!values.length) return null;
  // "Adds # to #" uses the average of the two values.
  return values.length >= 2 ? (values[0] + values[1]) / 2 : values[0];
}

const NUMBER = /[+-]?\d+(?:\.\d+)?/g;

interface Slot {
  v: number;
  lo: number;
  hi: number;
  ranged: boolean;
}

// Every number of the line in order. Like EE2: a roll outside its range (legacy) widens the range, and a fixed number is its own range.
function slotsOf(parts: ModPart[]): Slot[] {
  return parts.flatMap((p): Slot[] => {
    if (p.value === undefined) return [...(p.text ?? '').matchAll(NUMBER)].map((m) => ({ v: Number(m[0]), lo: Number(m[0]), hi: Number(m[0]), ranged: false }));
    if (p.min === undefined || p.max === undefined) return [{ v: p.value, lo: p.value, hi: p.value, ranged: false }];
    // Some uniques print the range backwards, e.g. 23(30-20)% reduced.
    return [{ v: p.value, lo: Math.min(p.min, p.max, p.value), hi: Math.max(p.min, p.max, p.value), ranged: true }];
  });
}

// The slots behind the searched values (numbers kept in the site text, like "per 10 Strength", are skipped).
function searchedSlots(slots: Slot[], values: number[]): Slot[] | null {
  const out: Slot[] = [];
  for (const s of slots) if (out.length < values.length && Math.abs(s.v) === Math.abs(values[out.length])) out.push(s);
  return out.length === values.length ? out : null;
}

// Range of the searched value; like EE2, "Adds 1 to 30(30-50)" averages the fixed 1 too (15.5 to 25.5).
export function bounds(parts: ModPart[], values?: number[]): { lo: number; hi: number } | null {
  const slots = slotsOf(parts);
  const used = (values?.length ? searchedSlots(slots, values) : null) ?? slots.filter((s) => s.ranged);
  const two = used.slice(0, 2);
  if (!two.some((s) => s.ranged)) return null;
  const avg = (f: (s: Slot) => number) => two.reduce((a, s) => a + f(s), 0) / two.length;
  return { lo: avg((s) => s.lo), hi: avg((s) => s.hi) };
}

// The game shows at most two.
const MAX_DECIMALS = 2;

// Lowers the value the game shows by the percentage, rounding down to its precision (1.5 → 1.3 at 10%).
// Like EE2, it stops at the tier's worst roll (a fixed +5 stays 5), and a stat where lower is better gets a maximum instead, raised by the percentage.
export function withRange(
  v: number,
  percent: number,
  b?: { lo: number; hi: number } | null,
  lowerBetter = false,
): { min: number | null; max: number | null } {
  const f = percent / 100;
  if (lowerBetter) return { min: null, max: Math.min(roundLike(v, v + Math.abs(v) * f, Math.ceil), b?.hi ?? Infinity) };
  const reduced = v >= 0 ? v * (1 - f) : v * (1 + f);
  return { min: Math.max(roundLike(v, reduced, Math.floor), b?.lo ?? -Infinity), max: null };
}

// Rounds `x` to the precision the game shows for `v`.
function roundLike(v: number, x: number, method: (n: number) => number): number {
  const decimals = Number.isInteger(v) ? 0 : Math.min(MAX_DECIMALS, String(v).split('.')[1]?.length ?? 0);
  const scale = 10 ** decimals;
  // The tiny epsilon keeps float noise (0.15 × 3 = 0.44999…) from rounding a step the wrong way.
  return method(x * scale + (method === Math.floor ? 1e-9 : -1e-9)) / scale;
}

// Like EE2 for uniques: the percentage is of the roll spread, never past the worst roll; a perfect roll is searched exactly.
export function uniqueRange(v: number, percent: number, b: { lo: number; hi: number }, lowerBetter = false): { min: number | null; max: number | null } {
  const step = ((b.hi - b.lo) * percent) / 100;
  if (lowerBetter) return v <= b.lo ? { min: null, max: v } : { min: null, max: Math.min(b.hi, roundLike(v, v + step, Math.ceil)) };
  if (v >= b.hi) return { min: v, max: null };
  return { min: Math.max(b.lo, roundLike(v, v - step, Math.floor)), max: null };
}

// Same rule for a defence or DPS made of rolled mods: whole numbers, as the site rounds them.
export const spreadRange = (v: number, percent: number, b: { lo: number; hi: number }): { min: number | null; max: number | null } =>
  uniqueRange(Math.floor(v), percent, { lo: Math.floor(b.lo), hi: Math.floor(b.hi) });

// The value of a line and the range it can roll; a fixed number is its own range.
export function lineRoll(parts: ModPart[]): { v: number; lo: number; hi: number } {
  const values = [...lineText(parts).matchAll(NUMBER)].map((m) => Number(m[0]));
  const v = value(values) ?? 0;
  return { v, ...(bounds(parts, values) ?? { lo: v, hi: v }) };
}

export const num = (v: string | undefined): number | null => {
  const m = /-?\d+(?:[.,]\d+)?/.exec(v ?? '');
  return m ? parseFloat(m[0].replace(',', '.')) : null;
};

export function avgRange(text: string): number {
  const m = [...text.matchAll(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g)];
  return m.reduce((a, x) => a + (parseFloat(x[1]) + parseFloat(x[2])) / 2, 0);
}

export const nf = (v: number | null | undefined, enabled = false): NumFilter => ({
  enabled: enabled && !!v,
  min: v ?? null,
  max: null,
});

// Lower reload is better (maximum only); the others, minimum only.
export function propRange(
  propKey: string,
  v: number,
  percent: number,
): { min: number | null; max: number | null } {
  const f = percent / 100;
  const r2 = (x: number, up: boolean) =>
    (up ? Math.ceil(x * 100 - 1e-9) : Math.floor(x * 100 + 1e-9)) / 100;
  if (propKey === 'reload_time') return { min: null, max: r2(v * (1 + f), true) };
  return { min: r2(v * (1 - f), false), max: null };
}
