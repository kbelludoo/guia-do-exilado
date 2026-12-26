// Which tier can take an item, and which names the player can add.
import type { LootfilterIntent, LootfilterTier } from '../background/bridge';
import { tierId } from './lootfilter-text';

// "Omen " catches every item with it in the name; a tier that wants whole names would never match it.
const partOfName = (base: string): boolean => /\s$/.test(base);
export const fitsTier = (tier: LootfilterTier, base: string): boolean => !tier.exactBases || !partOfName(base);

// A tier without a list of names cannot take a base (adding one would narrow it); in one switched off the item would drop with no look.
export const takesItem = (tier: LootfilterTier, from: LootfilterTier, base: string): boolean =>
  tierId(tier) !== tierId(from) && tier.editable && tier.enabled && tier.bases.length > 0 && fitsTier(tier, base);

// The names of each list, with the ones the player took out.
export function knownItems(tiers: readonly LootfilterTier[], intents: readonly LootfilterIntent[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (type: string, base: string) => out.set(type, (out.get(type) ?? new Set<string>()).add(base));
  for (const t of tiers) for (const b of t.bases) add(t.type, b);
  for (const i of intents) if ('base' in i && out.has(i.target.type)) add(i.target.type, i.base);
  return out;
}

// The tier an added item comes from; null when it is in none, or was taken out of this very tier.
export function holderFor(tier: LootfilterTier, base: string, tiers: readonly LootfilterTier[], intents: readonly LootfilterIntent[]): LootfilterTier | null {
  const holders = tiers.filter((t) => t.type === tier.type && t.enabled && tierId(t) !== tierId(tier) && t.bases.includes(base));
  for (const i of intents) {
    if (!('base' in i) || i.base !== base || i.target.type !== tier.type) continue;
    if (i.type === 'remove-base' && i.target.tier === tier.tier) return null;
    if (i.type === 'move-base' && i.from === tier.tier) return holders.find((t) => t.tier === i.target.tier) ?? holders[0] ?? null;
  }
  return holders[0] ?? null;
}
