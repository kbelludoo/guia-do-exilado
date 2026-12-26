// Well of Souls: the options read from the screen and their tiers for the class of the item in the Well. Pure: no Angular.
import type { RewardsScanLine } from '../../../../ipc/types';
import { closestKey, inside, lineKey, lineValues, rollOf, slotsOf, type TierInfo } from '../item-check/mod-tiers';
import type { ClassMods } from '../item-check/mod-tiers-data';

// Lines closer than this many line heights belong to the same option (a modifier with two effects).
const SAME_OPTION = 1.9;
// The button under the options and the like: an option always has a number.
const hasNumber = (o: WellOption): boolean => lineValues(o.text).length > 0;

export interface WellOption {
  // Lines joined by '\n', as in the Craft data.
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

// Tiers of flat damage overlap: `low` is the lowest tier the same numbers also fit.
export interface FitTier extends TierInfo {
  low?: number;
}

// The tier goes from tier to tierMax: ranges that overlap, or classes that disagree (sure = false).
export interface WellTier extends TierInfo {
  tierMax: number;
  sure: boolean;
}

export interface WellChoice {
  option: WellOption;
  info: WellTier;
  rank: number;
}

// One entry per option (null = this class cannot have it).
export interface ClassFit {
  slug: string;
  art: string[];
  tiers: (FitTier | null)[];
}

// The reader takes "%" for "96" now and then: "1796 increased", "+1796 to Fire Resistance".
export function fixPercent(text: string): string {
  return text
    .replace(/(\d)\s?(?:96|°\/[o0]|[o0]\/[o0])(?=\s+(?:increased|reduced|more|less|chance|faster|slower|of)\b)/gi, '$1%')
    .replace(/(\d)\s?(?:96|°\/[o0]|[o0]\/[o0])(?=\s+to\b.*\bresistances?\b)/gi, '$1%');
}

// The game's small capitals make "G" look like "C".
const fixLetters = (text: string): string => text.replace(/\bDAMACE\b/g, 'DAMAGE');

export function wellOptions(lines: readonly RewardsScanLine[]): WellOption[] {
  const out: WellOption[] = [];
  let lastLine: RewardsScanLine | null = null;
  for (const l of [...lines].sort((a, b) => a.y - b.y)) {
    const text = fixLetters(fixPercent(l.t));
    const prev = out[out.length - 1];
    if (prev && lastLine && l.y - lastLine.y < SAME_OPTION * Math.max(l.h, lastLine.h)) {
      const x = Math.min(prev.x, l.x);
      out[out.length - 1] = { text: prev.text + '\n' + text, x, y: prev.y, w: Math.max(prev.x + prev.w, l.x + l.w) - x, h: l.y + l.h - prev.y };
    } else out.push({ text, x: l.x, y: l.y, w: l.w, h: l.h });
    lastLine = l;
  }
  return out.filter(hasNumber);
}

type Row = ClassMods['rows'][number];
const ladderOf = (r: Row): string => `${r.fam}|${r.gen}|${r.own ? 1 : 0}`;
const rowText = (r: Row, lang: 'en' | 'pt'): string => (lang === 'pt' && r.pt ? r.pt : r.en);

// Modifiers of the class by the shape of their text, numbers left out.
function rowsByKey(rows: readonly Row[], lang: 'en' | 'pt'): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const k = lineKey(rowText(r, lang));
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  return map;
}

function tierIn(byKey: ReadonlyMap<string, Row[]>, key: string | null, text: string, lang: 'en' | 'pt'): FitTier | null {
  const rows = byKey.get(key ?? '') ?? [];
  const values = lineValues(text).map(Math.abs);
  let best: FitTier | null = null;
  for (const fam of new Set(rows.map(ladderOf))) {
    const steps = new Map<number, Row>();
    for (const r of rows) if (ladderOf(r) === fam && !steps.has(r.lvl)) steps.set(r.lvl, r);
    const ladder = [...steps.values()].sort((a, b) => b.lvl - a.lvl).map((r) => slotsOf(rowText(r, lang)));
    const fit = ladder.flatMap((ranges, i) => (ranges.length === values.length && ranges.every((r, k) => inside(values[k], r)) ? [i] : []));
    if (!fit.length) continue;
    const info = { ...tierInfo(ladder, fit[0], values, PAIR.test(text)), low: fit[fit.length - 1] + 1 };
    // Two ladders hold the value: the span covers both.
    const low = Math.max(info.low, best?.low ?? 0);
    best = { ...(!best || info.tier < best.tier ? info : best), low };
  }
  return best;
}

// "Adds 1 to 81": the second number is the one that matters.
const PAIR = /^\D*\d+ (to|a) \d/i;

function tierInfo(ladder: [number, number][][], at: number, values: number[], pair: boolean): TierInfo {
  const ranges = ladder[at];
  const rolls = ranges.flatMap((r, i) => (r[0] !== r[1] ? [rollOf(values[i], r[0], r[1])] : []));
  const main = pair ? 1 : Math.max(0, ranges.findIndex((r) => r[0] !== r[1]));
  const roll = rolls.length ? rolls.reduce((s, x) => s + x, 0) / rolls.length : 1;
  return { tier: at + 1, tiers: ladder.length, min: ranges[main][0], max: ranges[main][1], value: values[main], roll };
}

// Classes that can have the most of these options together (all of them, when the text was read right).
export function classFits(options: readonly WellOption[], classes: readonly ClassMods[], lang: 'en' | 'pt'): ClassFit[] {
  const maps = classes.map((c) => rowsByKey(c.rows, lang));
  // The closest text among all classes: one class alone would take "Charm Effect Duration" for "Flask Effect Duration".
  const all = new Map(maps.flatMap((m) => [...m]));
  const reads = options.map((o) => (o.text.includes('\n') ? [o.text, o.text.replace(/\n/g, ' ')] : [o.text]).map((text) => ({ text, key: closestKey(all, lineKey(text)) })));
  const fits = classes.map((c, i) => {
    const tiers = reads.map((texts) => texts.reduce<FitTier | null>((found, r) => found ?? tierIn(maps[i], r.key, r.text, lang), null));
    return { slug: c.slug, art: c.art, tiers };
  });
  const count = (f: ClassFit): number => f.tiers.filter(Boolean).length;
  const most = Math.max(0, ...fits.map(count));
  return most ? fits.filter((f) => count(f) === most) : [];
}

const sameTier = (a: TierInfo | null, b: TierInfo | null): boolean => a?.tier === b?.tier && a?.tiers === b?.tiers && a?.min === b?.min && a?.max === b?.max;

// True when the class still matters: the classes left give different tiers.
export const classesDisagree = (fits: readonly ClassFit[]): boolean => fits.some((f) => f.tiers.some((t, i) => !sameTier(t, fits[0].tiers[i])));

// Highest tier first, then the better roll. With classes that disagree the tier becomes a span and counts as its worst end.
export function wellChoices(options: readonly WellOption[], fits: readonly ClassFit[]): WellChoice[] {
  const found = options.flatMap((option, i) => {
    const infos = fits.flatMap((f) => f.tiers[i] ?? []).sort((a, b) => a.tier - b.tier || a.tiers - b.tiers);
    if (!infos.length) return [];
    return [{ option, info: { ...infos[0], tierMax: Math.max(...infos.map((t) => t.low ?? t.tier)), sure: fits.every((f) => sameTier(f.tiers[i], infos[0])) } }];
  });
  return found.sort((a, b) => a.info.tierMax - b.info.tierMax || b.info.roll - a.info.roll || a.option.y - b.option.y).map((c, i) => ({ ...c, rank: i + 1 }));
}
