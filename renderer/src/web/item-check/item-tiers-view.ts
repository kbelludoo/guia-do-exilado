// Rows of the tier list on the item card. Pure: the parsed item (English) plus the copied text in the game's language.
import type { ItemMod, ModPart, ParsedItem } from '../../parser/item-parser';
import { affixRoom, lookupLine, tierCount, type AffixRoom, type TierIndex } from './mod-tiers';

export interface TierRow {
  text: string;
  tier: number | null;
  tiers: number | null;
  // 0..1; null = a fixed value (no bar).
  roll: number | null;
  kind: 'explicit' | 'fractured' | 'desecrated' | 'crafted';
}

export interface TierView {
  rows: TierRow[];
  room: (AffixRoom & { max: number }) | null;
}

const KINDS = new Set<string>(['fractured', 'desecrated', 'crafted']);
const SHOWN = new Set(['prefix', 'suffix', 'desecrated', 'explicit']);
const SEP = /^-{8}$/;
// Same as the item parser: "92(80-99)" shows as "92".
const ROLL_RANGE = /([+-]?\d+(?:\.\d+)?)\([+-]?\d+(?:\.\d+)?(?:[-–][+-]?\d+(?:\.\d+)?)?\)/g;

// Same as the item parser, in both game languages.
const UNSCALABLE = /\s+—\s+(Unscalable Value|Valor não escalável)$/i;

const partsText = (parts: ModPart[]): string => parts.map((p) => p.text ?? p.shown ?? '').join('');

// Mod blocks of an advanced copy in the order the parser reads them (one block per "{ ... }" header).
export function rawModBlocks(raw: string): string[][] {
  const sections = raw
    .replace(/[\r\u200b]/g, '')
    .split('\n')
    .reduce<string[][]>((acc, l) => (SEP.test(l.trim()) ? acc.push([]) : acc[acc.length - 1].push(l.trim()), acc), [[]]);
  const blocks: string[][] = [];
  for (const sec of sections) {
    if (!sec.some((l) => l.startsWith('{'))) continue;
    let cur: string[] | null = null;
    let inReminder = false;
    for (const l of sec) {
      if (l.startsWith('(')) inReminder = true;
      if (inReminder) {
        if (l.endsWith(')')) inReminder = false;
        continue;
      }
      if (l.startsWith('{') && l.endsWith('}')) {
        blocks.push((cur = []));
        continue;
      }
      if (!cur) blocks.push((cur = []));
      cur.push(l.replace(UNSCALABLE, '').replace(ROLL_RANGE, '$1').replace(/\s+\((implicit|rune|enchant|desecrated|crafted|fractured|implícito|runa|encantamento|profanado|criado|fraturado)\)$/i, ''));
    }
  }
  return blocks;
}

// The game shows "Tier: 1" for the best; the Craft data fills in the count and items copied without tiers.
export function tierView(item: ParsedItem, raw: string, index: TierIndex | null): TierView {
  if (item.rarity !== 'Magic' && item.rarity !== 'Rare') return { rows: [], room: null };
  const blocks = rawModBlocks(raw);
  // Sections without a header (runes, "(rune)" lines) come first and have no block: the blocks match the last mods.
  const skip = item.mods.length - blocks.length;
  const sameOrder = skip >= 0 && item.mods.slice(0, skip).every((m) => !m.name && !m.tier && !m.tags);
  const rows: TierRow[] = [];
  item.mods.forEach((m: ItemMod, i) => {
    if (!SHOWN.has(m.kind) || !m.lines.length) return;
    const en = m.lines.map(partsText);
    const found = index && (!m.tier || m.roll === undefined) ? lookupLine(index, en[0]) : null;
    const tier = m.tier ?? found?.tier ?? null;
    if (m.kind === 'explicit' && !tier) return;
    const tiers = tier && index ? (found?.tiers ?? tierCount(index, en[0], tier)) : null;
    const roll = m.roll ?? (found && found.min !== found.max ? found.roll : null);
    const block = sameOrder ? blocks[i - skip] : undefined;
    const text = (block?.length ? block : en).join('\n');
    const origin = m.origin ?? m.kind;
    rows.push({ text, tier, tiers, roll, kind: KINDS.has(origin) ? (origin as TierRow['kind']) : 'explicit' });
  });
  const room = item.advanced && item.maxAffixes ? { ...affixRoom(item.prefixes, item.suffixes, item.maxAffixes), max: item.maxAffixes } : null;
  return { rows, room };
}
