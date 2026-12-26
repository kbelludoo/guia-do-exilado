import { scaleParts, type ItemMod, type ModPart, type ParsedItem } from '../../../parser/item-parser';

// `normal` and `refined` are trade item ids (rings and amulets use normal; jewels, refined).
export interface CatalystType {
  id: string;
  tags: string[];
  normal: string;
  refined: string;
}

export const CATALYSTS: CatalystType[] = [
  { id: 'life', tags: ['Life'], normal: 'flesh-catalyst', refined: 'refined-flesh-catalyst' },
  { id: 'mana', tags: ['Mana'], normal: 'neural-catalyst', refined: 'refined-neural-catalyst' },
  { id: 'defences', tags: ['Armour', 'Evasion', 'Energy Shield'], normal: 'carapace-catalyst', refined: 'refined-carapace-catalyst' },
  { id: 'physical', tags: ['Physical'], normal: 'uul-netols-catalyst', refined: 'refined-uul-netols-catalyst' },
  { id: 'fire', tags: ['Fire'], normal: 'xophs-catalyst', refined: 'refined-xophs-catalyst' },
  { id: 'cold', tags: ['Cold'], normal: 'tuls-catalyst', refined: 'refined-tuls-catalyst' },
  { id: 'lightning', tags: ['Lightning'], normal: 'eshs-catalyst', refined: 'refined-eshs-catalyst' },
  { id: 'chaos', tags: ['Chaos'], normal: 'chayulas-catalyst', refined: 'refined-chayulas-catalyst' },
  { id: 'attack', tags: ['Attack'], normal: 'reaver-catalyst', refined: 'refined-reaver-catalyst' },
  { id: 'caster', tags: ['Caster'], normal: 'sibilant-catalyst', refined: 'refined-sibilant-catalyst' },
  { id: 'speed', tags: ['Speed'], normal: 'skittering-catalyst', refined: 'refined-skittering-catalyst' },
  { id: 'attribute', tags: ['Attribute'], normal: 'adaptive-catalyst', refined: 'refined-adaptive-catalyst' },
  { id: 'minion', tags: ['Minion'], normal: 'necrotic-catalyst', refined: 'refined-necrotic-catalyst' },
];

// Game terms of the tags, to show them in the game language.
export const TAG_TERMS: Record<string, string> = {
  Life: 'def.life',
  Mana: 'def.mana',
  Armour: 'def.armour',
  Evasion: 'def.evasion',
  'Energy Shield': 'def.es',
  Physical: 'tag.physical',
  Fire: 'elem.fire',
  Cold: 'tag.cold',
  Lightning: 'tag.lightning',
  Chaos: 'elem.chaos',
  Attack: 'tag.attack',
  Caster: 'tag.caster',
  Speed: 'tag.speed',
  Attribute: 'tag.attribute',
  Minion: 'tag.minion',
};

// Jewels only 0 or 20.
export function catalystAmounts(itemClass: string): number[] {
  return itemClass === 'Jewels' ? [0, 20] : [0, 20, 30, 40, 50];
}

// Ring, amulet or jewel, not unique and still modifiable.
export function canCatalyst(item: ParsedItem): boolean {
  return /^(Rings|Amulets|Jewels)$/.test(item.itemClass) && item.rarity !== 'Unique' && item.rarity !== 'Normal' && !item.corrupted && !item.mirrored && !item.sanctified && !item.unidentified;
}

function tagsOf(mod: ItemMod): Set<string> {
  return new Set(
    (mod.tags ?? '')
      .split(/[,—]/)
      .map((t) => t.trim())
      .filter((t) => t && !/%\s*Increased/i.test(t)),
  );
}

// Removes the current catalyst bonus and applies `amount`% to mods with one of the type's tags; null/0 = no bonus.
export function applyCatalyst(item: ParsedItem, type: CatalystType | null, amount: number): ParsedItem {
  const out = JSON.parse(JSON.stringify(item)) as ParsedItem;
  const wanted = new Set(type?.tags ?? []);
  for (const mod of out.mods) {
    const base: ModPart[][] = JSON.parse(JSON.stringify(mod.baseLines ?? mod.lines));
    const hit = amount > 0 && [...tagsOf(mod)].some((t) => wanted.has(t));
    if (hit) for (const parts of base) scaleParts(parts, amount);
    mod.lines = base;
    mod.incr = hit ? amount : 0;
  }
  out.quality = amount > 0 ? amount : undefined;
  return out;
}
