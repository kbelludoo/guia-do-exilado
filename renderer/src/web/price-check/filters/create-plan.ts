import type { PricePlan, PricePreset } from './interfaces';
import { canonicalClass } from './item-classes';
import { createExchangePlan } from './create-exchange-plan';
import { createGemPlan } from './create-gem-filters';
import { createBasePlan, createItemPlan } from './create-item-filters';
import { createStatFilters, type TierCounter } from './create-stat-filters';
import { applyPreset } from './create-presets';
import { checkTabletMods } from './tablet-mods';
import type { ParsedItem } from '../../../parser/item-parser';
import type { PriceDataService } from '../trade/price-data.service';

export function buildPlan(rawItem: ParsedItem, data: PriceDataService, range: number, preset: PricePreset = 'pseudo', tiersOf?: TierCounter): PricePlan {
  const item: ParsedItem = { ...rawItem, itemClass: canonicalClass(rawItem.itemClass) };
  const base = createBasePlan(item);

  const exchange = createExchangePlan(item, data, base);
  if (exchange) return exchange;
  if (item.rarity === 'Gem' || /Gems$/.test(item.itemClass)) return createGemPlan(item, base);

  const plan = createItemPlan(item, data, base);
  if (plan.mode === 'unsupported') return plan;
  // tiersOf given = the best mods of a rare item start checked; without it, only the pseudo mods and important properties.
  const { stats, unmatched } = createStatFilters(item, data, range, plan.isWaystone, item.rarity === 'Rare' && item.advanced ? tiersOf : undefined);
  const done = applyPreset(item, plan, stats, unmatched, range, preset, data);
  const bestTablet = !!tiersOf && item.rarity === 'Rare' && item.itemClass === 'Tablets' && !done.statsIgnored;
  return bestTablet ? { ...done, stats: checkTabletMods(done.stats, done.baseType) } : done;
}
