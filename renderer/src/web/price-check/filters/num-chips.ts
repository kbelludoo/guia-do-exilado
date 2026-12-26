import type { ItemFilterState, PricePlan } from './interfaces';

export type NumKey = 'ilvl' | 'quality' | 'gemLevel' | 'tier' | 'sockets' | 'gemSockets' | 'unidTier' | 'reqLevel' | 'areaLevel';

export interface NumChip {
  key: NumKey;
  label: string;
  max: boolean;
  maxOnly?: boolean;
}

// `start` = the filters as the item set them: a chip stays on screen while the player types 0 or clears it.
export function numChipsOf(p: PricePlan, start: ItemFilterState): NumChip[] {
  if (p.mode !== 'search') return [];
  const out: NumChip[] = [];
  if (start.ilvl.min !== null && !p.unique && !p.gem && !p.isWaystone) out.push({ key: 'ilvl', label: 'price.ilvl', max: false });
  if (p.isWaystone && start.tier.min) out.push({ key: 'tier', label: 'price.tier', max: true });
  if (p.gem) out.push({ key: 'gemLevel', label: 'price.gemLevel', max: true });
  if (p.gem && start.gemSockets.min) out.push({ key: 'gemSockets', label: 'price.gemSockets', max: false });
  if (start.areaLevel?.min) out.push({ key: 'areaLevel', label: 'price.areaLevel', max: true });
  if (start.unidTier?.min) out.push({ key: 'unidTier', label: 'price.unidTier', max: false });
  if (start.quality.min) out.push({ key: 'quality', label: 'price.quality', max: false });
  if (!p.gem && start.sockets.min) out.push({ key: 'sockets', label: 'price.sockets', max: false });
  if (start.reqLevel.max && !p.gem && !p.unique && !p.isWaystone) out.push({ key: 'reqLevel', label: 'price.reqLevel', max: false, maxOnly: true });
  return out;
}
