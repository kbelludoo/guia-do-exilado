// One shape for every item the Upgrader draws: equipped (PoB2), listed (trade) or copied (game text).
import type { FollowItem } from '../../../../ipc/models';
import type { PobTraderItemCard } from '../background/bridge';
import type { ItemTextView } from '../compare/item-text';

export type CardModKind = 'explicit' | 'implicit' | 'enchant' | 'rune' | 'fractured' | 'desecrated' | 'crafted';

export interface CardMod {
  text: string;
  kind: CardModKind;
  tier?: string;
}

export interface CardView {
  rarity: string;
  props: { label: string; value: string }[];
  mods: CardMod[];
  flags: string[];
}

export const EMPTY_CARD: CardView = { rarity: 'normal', props: [], mods: [], flags: [] };

export function cardOfEquipped(it: FollowItem): CardView {
  return {
    ...EMPTY_CARD,
    rarity: String(it.rarity).toLowerCase(),
    mods: it.mods.map((text, i) => ({ text, kind: i < it.implicitCount ? 'implicit' : 'explicit' })),
  };
}

export function cardOfText(it: ItemTextView): CardView {
  return { rarity: it.rarity, props: it.props, mods: it.mods, flags: it.flags };
}

type ListedMod = PobTraderItemCard['explicit_mods'][number];

function listedKind(m: ListedMod): CardModKind {
  if (m.fractured) return 'fractured';
  if (m.desecrated) return 'desecrated';
  return m.crafted ? 'crafted' : 'explicit';
}

export function cardOfListing(c: PobTraderItemCard, props: CardView['props'], flags: string[]): CardView {
  const of = (kind: CardModKind, mods: ListedMod[]): CardMod[] => mods.map((m) => ({ text: m.text, kind }));
  return {
    rarity: c.rarity.toLowerCase(),
    props: [...c.properties.map((p) => ({ label: p.label, value: p.value })), ...props],
    mods: [
      ...of('enchant', c.enchant_mods),
      ...of('rune', c.rune_mods),
      ...of('implicit', c.implicit_mods),
      ...c.explicit_mods.map((m) => ({ text: m.text, kind: listedKind(m), tier: m.tier })),
    ],
    flags,
  };
}
