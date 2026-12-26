import type { PricePlan } from '../filters/interfaces';

export type HeadTone = 'normal' | 'magic' | 'rare' | 'unique' | 'gem' | 'currency';

export interface ItemHead {
  name: string;
  base: string;
  tone: HeadTone;
}

const TONES: Record<string, HeadTone> = { Magic: 'magic', Rare: 'rare', Unique: 'unique', Gem: 'gem', Currency: 'currency' };

type HeadPlan = Pick<PricePlan, 'title' | 'subtitle' | 'rarity' | 'categoryLabel' | 'fixedLabel' | 'isWaystone' | 'unique' | 'gem'> & { bulk: { text: string } | null };

// `itemName` is the name written on the item: the plan of a waystone only keeps its tier.
export function itemHead(p: HeadPlan, itemName: string): ItemHead {
  const tone = TONES[p.rarity] ?? 'normal';
  if (p.bulk) return { name: p.bulk.text, base: p.categoryLabel, tone: tone === 'gem' ? 'gem' : 'currency' };
  if (p.gem) return { name: p.gem, base: p.fixedLabel, tone: 'gem' };
  if (p.unique) return { name: p.unique.name, base: p.categoryLabel, tone: 'unique' };
  if (p.isWaystone && itemName && itemName !== p.title) return { name: itemName, base: p.title, tone };
  return { name: p.title, base: p.subtitle, tone };
}
