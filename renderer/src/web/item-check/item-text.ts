// Texts of the item card. Pure: no Angular.
import { CANNOT_USE } from '../../parser/item-parser';
import { numberParts, type TextPart } from '../ui/mod-row';

export interface CopiedHead {
  // Class as the game wrote it ("Helmets").
  itemClass: string;
  names: string[];
}

// Name and base as copied, so they follow the game's language like the modifiers.
export function copiedHead(raw: string): CopiedHead {
  const lines = raw.replace(/[\r\u200b]/g, '').split('\n').map((l) => l.trim());
  const start = lines.findIndex((l) => /^(Rarity|Raridade):/.test(l));
  if (start < 0) return { itemClass: '', names: [] };
  // The "cannot use" warning and its separator come before the name.
  const warning = lines.findIndex((l) => CANNOT_USE.test(l));
  const rest = lines.slice(warning > start ? warning + 2 : start + 1);
  const end = rest.findIndex((l) => /^-{8}$/.test(l));
  const cls = lines.find((l) => /^(Item Class|Classe do Item):/.test(l)) ?? '';
  return { itemClass: cls.slice(cls.indexOf(':') + 1).trim(), names: rest.slice(0, end < 0 ? 2 : end).filter(Boolean).slice(0, 2) };
}

// "+#%" with "+34%" or "34": one sign and one percent sign.
const place = (slot: string, value: string): string => (/^[+-]/.test(value) ? '' : slot.replace(/#%?/, '')) + value + (slot.endsWith('%') && !value.endsWith('%') ? '%' : '');

// "Monsters have # Critical Damage Bonus" + "+22%": the value goes to its place; a label without "#" gets it at the end.
export function modLabel(label: string, value: string): TextPart[] {
  const values = value ? value.split('/') : [];
  const slots = label.match(/[+-]?#%?/g) ?? [];
  if (slots.length && slots.length === values.length) return numberParts(slots.reduce((t, slot, i) => t.replace(slot, () => place(slot, values[i])), label));
  const text = label.replace(/[+-]?#%?/g, ' ').replace(/\s+/g, ' ').trim();
  if (!value) return [{ t: text, b: false }];
  // "less effect of Curses on Monsters" is written without its number in the mod list.
  if (/^(less|more|reduced|increased) /.test(text)) return [{ t: value, b: true }, { t: ' ' + text, b: false }];
  return [{ t: text + ' ', b: false }, { t: value, b: true }];
}

// The "3/3" counts of a line apart, to show them in bold.
export function countParts(text: string): TextPart[] {
  return text
    .split(/(\d+\/\d+)/)
    .filter((t) => t !== '')
    .map((t) => ({ t, b: /^\d+\//.test(t) }));
}
