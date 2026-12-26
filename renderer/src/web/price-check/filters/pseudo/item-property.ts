import type { PricePlan, StatFilter } from '../interfaces';
import { PDPS_CLASSES } from '../item-classes';
import { avgRange, lineRoll, lineText, num, propRange, spreadRange, withRange } from '../util';
import type { ParsedItem } from '../../../../parser/item-parser';

export function propertyFilters(item: ParsedItem, range: number): StatFilter[] {
  const out: StatFilter[] = [];
  const prop = (re: RegExp) => item.properties.find((p) => re.test(p.label))?.value;
  const mk = (propKey: string, text: string, v: number, enabled: boolean): StatFilter => {
    const r = withRange(v, range);
    return { key: 'prop:' + propKey, kind: 'prop', tradeId: '', propKey, tag: 'property', text, value: v, orig: v, enabled, min: r.min, max: r.max };
  };
  const ar = num(prop(/^Armour$/));
  const ev = num(prop(/^Evasion( Rating)?$/));
  const es = num(prop(/^Energy Shield$/));
  const defences = [ar, ev, es].filter((x): x is number => !!x && x > 0);
  if (defences.length) {
    // Like EE2: every defence of the piece starts on, hybrid bases included.
    if (ar) out.push(mk('ar', `Armour: ${ar}`, ar, true));
    if (ev) out.push(mk('ev', `Evasion: ${ev}`, ev, true));
    if (es) out.push(mk('es', `Energy Shield: ${es}`, es, true));
  }
  const aps = num(prop(/^Attacks per Second$/));
  if (aps) {
    const phys = avgRange(prop(/^Physical Damage$/) ?? '');
    const ele = elementalHit(prop);
    const pdps = phys * aps;
    const edps = ele * aps;
    const dps = pdps + edps;
    if (dps > 0) {
      // With elemental damage the total DPS comes checked; physical only on weapons where it matters.
      if (edps > 0) out.push(mk('dps', `Total DPS: ${dps.toFixed(1)}`, dps, true));
      if (edps > 0) out.push(mk('edps', `Elemental DPS: ${edps.toFixed(1)}`, edps, edps / dps >= 0.15));
      if (pdps > 0) out.push(mk('pdps', `Physical DPS: ${pdps.toFixed(1)}`, pdps, PDPS_CLASSES.has(item.itemClass) && pdps / dps >= 0.67));
    }
  }
  const spirit = num(prop(/^Spirit$/));
  if (spirit && spirit > 0) out.push(mk('spirit', `Spirit: ${spirit}`, spirit, true));
  // Block, runic ward, attacks per second, critical and reload come unchecked.
  const dec = (propKey: string, text: string, v: number): StatFilter => {
    const r = propRange(propKey, v, range);
    return { key: 'prop:' + propKey, kind: 'prop', tradeId: '', propKey, tag: 'property', text, value: v, orig: v, enabled: false, min: r.min, max: r.max };
  };
  const block = num(prop(/^Block chance$/));
  if (block && block > 0) out.push(mk('block', `Block: ${block}%`, block, false));
  const ward = num(prop(/^Runic Ward$/));
  if (ward && ward > 0) out.push(mk('ward', `Runic Ward: ${ward}`, ward, false));
  if (aps) out.push(dec('aps', `Attacks per Second: ${aps}`, aps));
  const crit = num(prop(/^Critical Hit Chance$/));
  if (crit && crit > 0) out.push(dec('crit', `Critical Hit Chance: ${crit}%`, crit));
  const reload = num(prop(/^Reload Time$/));
  if (reload && reload > 0) out.push(dec('reload_time', `Reload Time: ${reload}`, reload));
  return out;
}

type QualityProp = 'ar' | 'ev' | 'es' | 'pdps';
type RolledProp = QualityProp | 'edps' | 'aps' | 'spirit';

interface Roll {
  v: number;
  lo: number;
  hi: number;
}

const ALL_DEFENCES = 'armour, evasion and energy shield';
const INCREASED: Record<RolledProp, string[]> = {
  ar: ['armour', 'armour and evasion', 'armour and energy shield', ALL_DEFENCES],
  ev: ['evasion rating', 'evasion', 'armour and evasion', 'evasion and energy shield', ALL_DEFENCES],
  es: ['energy shield', 'armour and energy shield', 'evasion and energy shield', ALL_DEFENCES],
  pdps: ['physical damage'],
  edps: [],
  aps: ['attack speed'],
  spirit: ['spirit'],
};
const FLAT: Record<RolledProp, RegExp | null> = {
  ar: /^[+-]?\d+ to armour$/i,
  ev: /^[+-]?\d+ to evasion rating$/i,
  es: /^[+-]?\d+ to maximum energy shield$/i,
  pdps: /^adds \d+ to \d+ physical damage$/i,
  edps: /^adds \d+ to \d+ (fire|cold|lightning) damage$/i,
  aps: null,
  spirit: /^[+-]?\d+ to spirit$/i,
};

const sumRolls = (rolls: readonly Roll[]): Roll => rolls.reduce((a, r) => ({ v: a.v + r.v, lo: a.lo + r.lo, hi: a.hi + r.hi }), { v: 0, lo: 0, hi: 0 });

// "Alternating every 5 seconds:" and the like are not in the number the game shows.
const fixedLines = (item: ParsedItem) => item.mods.filter((m) => !m.lines.some((parts) => /:$/.test(lineText(parts).trim()))).flatMap((m) => m.lines);

function increasedFor(item: ParsedItem, kind: RolledProp): Roll {
  return sumRolls(
    fixedLines(item).flatMap((parts): Roll[] => {
      const mm = /^\+?\d+(?:\.\d+)?% (increased|reduced) (.+)$/i.exec(lineText(parts).trim());
      if (!mm || !INCREASED[kind].includes(mm[2].toLowerCase().trim())) return [];
      const r = lineRoll(parts);
      return [mm[1].toLowerCase() === 'reduced' ? { v: -r.v, lo: -r.hi, hi: -r.lo } : r];
    }),
  );
}

const flatFor = (item: ParsedItem, kind: RolledProp): Roll =>
  sumRolls(
    fixedLines(item)
      .filter((parts) => FLAT[kind]?.test(lineText(parts).trim()))
      .map((parts) => lineRoll(parts)),
  );

// Worst and best value the item could have rolled, at this quality.
function spreadOf(item: ParsedItem, kind: RolledProp, total: number, quality: number): Roll {
  const oldQ = isQualityProp(kind) ? (item.quality ?? 0) : 0;
  const newQ = isQualityProp(kind) ? quality : 0;
  const inc = increasedFor(item, kind);
  const flat = flatFor(item, kind);
  const base = total / (1 + oldQ / 100) / (1 + inc.v / 100) - flat.v;
  const at = (f: number, i: number) => (base + f) * (1 + i / 100) * (1 + newQ / 100);
  return { v: at(flat.v, inc.v), lo: at(flat.lo, inc.lo), hi: at(flat.hi, inc.hi) };
}

const isQualityProp = (kind: string): kind is QualityProp => ['ar', 'ev', 'es', 'pdps'].includes(kind);
const times = (a: Roll, b: Roll): Roll => ({ v: a.v * b.v, lo: a.lo * b.lo, hi: a.hi * b.hi });

function propSpread(item: ParsedItem, propKey: string, quality: number): Roll | null {
  const prop = (re: RegExp) => item.properties.find((p) => re.test(p.label))?.value ?? '';
  const single: Record<string, RegExp> = { ar: /^Armour$/, ev: /^Evasion( Rating)?$/, es: /^Energy Shield$/, spirit: /^Spirit$/ };
  if (single[propKey]) return spreadOf(item, propKey as RolledProp, num(prop(single[propKey])) ?? 0, quality);
  if (!['dps', 'pdps', 'edps'].includes(propKey)) return null;
  const aps = spreadOf(item, 'aps', num(prop(/^Attacks per Second$/)) ?? 0, 0);
  const pdps = times(spreadOf(item, 'pdps', avgRange(prop(/^Physical Damage$/)), quality), aps);
  const edps = times(spreadOf(item, 'edps', elementalHit(prop), 0), aps);
  return propKey === 'pdps' ? pdps : propKey === 'edps' ? edps : sumRolls([pdps, edps]);
}

const elementalHit = (prop: (re: RegExp) => string | undefined): number =>
  avgRange(prop(/^Elemental Damage$/) ?? '') || ['Fire', 'Cold', 'Lightning'].reduce((a, e) => a + avgRange(prop(new RegExp(`^${e} Damage$`)) ?? ''), 0);

// Like EE2: a unique is searched by its defences, DPS and spirit when they can roll; fixed ones come with the name.
export function uniqueProperties(item: ParsedItem, range: number): StatFilter[] {
  return propertyFilters(item, range).flatMap((s) => {
    const b = s.enabled && s.propKey && s.value !== null ? propSpread(item, s.propKey, item.quality ?? 0) : null;
    if (!b || Math.floor(b.hi) <= Math.floor(b.lo)) return [];
    return [{ ...s, lo: b.lo, hi: b.hi, ranged: true, ...spreadRange(s.value!, range, b) }];
  });
}

// A unique may be left with the total DPS alone, and the physical part of it still grows.
export const qualityCounts = (stats: readonly StatFilter[], item: ParsedItem): boolean =>
  stats.some((s) => s.kind === 'prop' && !!s.propKey && (isQualityProp(s.propKey) || (s.propKey === 'dps' && item.properties.some((p) => p.label === 'Physical Damage'))));

// Like EE2: quality multiplies the total, it is not added to the "% increased".
export function applyQuality(plan: PricePlan, item: ParsedItem, quality: number | null, range: number): PricePlan {
  const oldQ = item.quality ?? 0;
  const newQ = quality ?? oldQ;
  const stats = plan.stats.map((s) => {
    if (s.kind !== 'prop' || !s.propKey || s.orig === undefined || !['ar', 'ev', 'es', 'pdps'].includes(s.propKey)) return s;
    const v = (s.orig * (100 + newQ)) / (100 + oldQ);
    const b = s.lo !== undefined ? propSpread(item, s.propKey, newQ) : null;
    const r = b ? spreadRange(v, range, b) : withRange(v, range);
    const label = s.text.split(':')[0];
    const shown = s.propKey === 'pdps' ? v.toFixed(1) : String(Math.round(v));
    return { ...s, value: v, text: `${label}: ${shown}`, min: r.min, max: r.max, ...(b ? { lo: b.lo, hi: b.hi } : {}) };
  });
  const out = stats.map((s) => {
    if (s.propKey !== 'dps' || s.orig === undefined) return s;
    const spread = propSpread(item, 'dps', newQ);
    const v = spread?.v ?? s.orig;
    const b = s.lo !== undefined ? spread : null;
    const r = b ? spreadRange(v, range, b) : withRange(v, range);
    return { ...s, value: v, text: `Total DPS: ${v.toFixed(1)}`, min: r.min, max: r.max, ...(b ? { lo: b.lo, hi: b.hi } : {}) };
  });
  return { ...plan, stats: out, simQuality: quality === null || newQ === oldQ ? null : newQ };
}
