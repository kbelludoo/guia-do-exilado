// Item whose picture marks each special kind of modifier.
export const MOD_KIND_ITEM: Record<string, string> = {
  corrupted: 'Vaal Orb',
  fractured: 'Fracturing Orb',
  desecrated: 'Preserved Rib',
  crafted: 'Essence of Abrasion',
  rune: 'Desert Rune',
};

// From T4 on the tier tag is grey.
export const tierTone = (tier: number): string => 't-' + (tier > 3 ? 'low' : tier);

export interface TextPart {
  t: string;
  b: boolean;
}

// The numbers of a line apart, to show them in bold.
export function numberParts(text: string): TextPart[] {
  return text
    .split(/([+-]?\d+(?:[.,]\d+)?%?)/)
    .filter((t) => t !== '')
    .map((t) => ({ t, b: /^[+-]?\d/.test(t) }));
}
