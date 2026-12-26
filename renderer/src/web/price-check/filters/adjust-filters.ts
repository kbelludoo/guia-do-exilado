import type { PricePlan, StatFilter } from './interfaces';
import { DECIMAL_PROPS } from './item-classes';
import { propRange, spreadRange, uniqueRange, withRange } from './util';

// Counts (uses remaining, empty affixes, charm slots, repeated legacies) are always searched at the exact value.
const isCount = (s: StatFilter): boolean => !!s.variant || s.tradeId.startsWith('pseudo.pseudo_number_of_') || /charm slot/i.test(s.key);
// The number of a timeless jewel only picks its tree: a higher one is not better, so only the name in the line is searched.
const isSeed = (s: StatFilter): boolean => /passives in radius are conquered by/i.test(s.key);

// 0 = exact match, 10 = broad (-10%).
export function applyRange(plan: PricePlan, percent: number): PricePlan {
  if (plan.fixedRange) return plan;
  const pct = Math.min(percent, plan.maxRange ?? percent);
  const unique = plan.rarity === 'Unique';
  const stats = plan.stats.map((s) => {
    if (s.value === null || s.option !== undefined || isCount(s)) return s;
    if (isSeed(s)) return { ...s, min: null, max: null };
    if (s.kind === 'prop' && s.lo !== undefined && s.hi !== undefined) return { ...s, ...spreadRange(s.value, pct, { lo: s.lo, hi: s.hi }) };
    if (s.kind === 'prop' && s.propKey && DECIMAL_PROPS.has(s.propKey))
      return { ...s, ...propRange(s.propKey, s.value, pct) };
    const b = s.lo !== undefined && s.hi !== undefined ? { lo: s.lo, hi: s.hi } : null;
    const r = unique && s.kind === 'stat' && b && b.hi > b.lo ? uniqueRange(s.value, pct, b, s.lowerBetter) : withRange(s.value, pct, b, s.lowerBetter);
    return { ...s, min: r.min, max: r.max };
  });
  return { ...plan, stats };
}
