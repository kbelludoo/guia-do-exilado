import type { StatFilter } from '../interfaces';
import { rareSideMax, type ParsedItem } from '../../../../parser/item-parser';

// "has N empty affixes" for items that can still get mods; checked only in the "Item base" preset.
export function emptyModifierFilter(item: ParsedItem, stats: StatFilter[], isWaystone: boolean, baseMode: boolean): StatFilter | null {
  if (isWaystone || item.corrupted || item.mirrored || item.sanctified || item.unidentified) return null;
  if (item.rarity !== 'Rare' && item.rarity !== 'Magic') return null;
  const total = item.prefixes + item.suffixes;
  if (!total) return null;
  const per = item.rarity === 'Magic' ? 1 : rareSideMax(item.itemClass);
  let maxPre = per;
  let maxSuf = per;
  for (const s of stats) {
    const m = /^(?:[+-]?#) (Prefix|Suffix) Modifiers? allowed$/i.exec(s.text.replace(/\d+/g, '#'));
    if (!m || s.value === null) continue;
    if (/prefix/i.test(m[1])) maxPre += s.value;
    else maxSuf += s.value;
  }
  maxPre = Math.max(0, maxPre);
  maxSuf = Math.max(0, maxSuf);
  const emptyPre = maxPre - item.prefixes;
  const emptySuf = maxSuf - item.suffixes;
  if (emptyPre + emptySuf <= 0) return null;
  const kind = item.suffixes === maxSuf ? 'prefix' : item.prefixes === maxPre ? 'suffix' : 'affix';
  const n = kind === 'prefix' ? emptyPre : kind === 'suffix' ? emptySuf : emptyPre + emptySuf;
  const id = `pseudo.pseudo_number_of_empty_${kind}_mods`;
  const text = kind === 'affix' ? `${n} Empty Modifiers` : `${n} Empty ${kind === 'prefix' ? 'Prefix' : 'Suffix'} Modifiers`;
  return { key: id, kind: 'stat', tradeId: id, tag: 'pseudo', text, value: n, enabled: baseMode, hidden: !baseMode, min: n, max: null };
}
