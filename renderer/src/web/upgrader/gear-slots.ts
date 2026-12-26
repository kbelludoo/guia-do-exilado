// Equipment slots of the pasted character, named the way PoB2 names them (what the trade search needs).
import type { CharacterStage, FollowItem } from '../../../../ipc/models';
import { DOLL_AREA, FLASK_SLOTS } from '../builds/follow/follow-doll-layout';

export type GearKind = 'gear' | 'flask' | 'charm' | 'jewel';

export interface GearSlot {
  key: string;
  // '' for jewels, which are not in the inventory grid.
  slot: string;
  slotName: string;
  nodeId: number | null;
  kind: GearKind;
  item: FollowItem | null;
}

interface JewelSocket {
  slot_name: string;
  node_id?: number | null;
  is_jewel: boolean;
}

const POB_SLOT: Readonly<Record<string, string>> = {
  weapon: 'Weapon 1',
  offhand: 'Weapon 2',
  helmet: 'Helmet',
  body: 'Body Armour',
  gloves: 'Gloves',
  boots: 'Boots',
  amulet: 'Amulet',
  ring1: 'Ring 1',
  ring2: 'Ring 2',
  ring3: 'Ring 3',
  belt: 'Belt',
};

// Only shown when the character has it.
const EXTRA_SLOT = 'ring3';

export function slotKey(slotName: string, nodeId: number | null | undefined): string {
  return nodeId === null || nodeId === undefined ? slotName : `node:${nodeId}`;
}

// 'Weapon 1 Swap' and 'Weapon 1 Set 3' are the same slot on screen as 'Weapon 1'.
export const screenSlot = (slotName: string): string => slotName.replace(/^(Weapon [12]) (?:Swap|Set 3)$/, '$1');

export function pobSlotName(slot: string): string {
  const numbered = /^(flask|charm)(\d)$/.exec(slot);
  return numbered ? `${numbered[1] === 'flask' ? 'Flask' : 'Charm'} ${numbered[2]}` : (POB_SLOT[slot] ?? '');
}

function kindOf(slot: string): GearKind {
  if (slot.startsWith('flask')) return 'flask';
  return slot.startsWith('charm') ? 'charm' : 'gear';
}

// Every equipment slot, even empty (an empty one can be searched too); charms and jewels only when there are any.
export function gearSlots(stage: CharacterStage | null, sockets: readonly JewelSocket[] = []): GearSlot[] {
  if (!stage) return [];
  const bySlot = new Map(stage.items.map((i) => [i.slot as string, i]));
  // The build is calculated with another weapon set: its weapons are the ones shown.
  const inUse = sockets.map((s) => s.slot_name).filter((name) => screenSlot(name) !== name);
  for (const name of inUse) {
    const slot = screenSlot(name) === 'Weapon 1' ? 'weapon' : 'offhand';
    const found = (stage.otherWeapons ?? []).find((w) => w.slotName === name);
    if (found) bySlot.set(slot, { slot, ...found.item } as FollowItem);
    else bySlot.delete(slot);
  }
  const fixed = [...Object.keys(DOLL_AREA).filter((s) => s !== EXTRA_SLOT || bySlot.has(s)), ...FLASK_SLOTS];
  const charms = [...bySlot.keys()].filter((s) => s.startsWith('charm')).sort();
  const worn = [...fixed, ...charms].map((slot): GearSlot => {
    const slotName = pobSlotName(slot);
    return { key: slotName, slot, slotName, nodeId: null, kind: kindOf(slot), item: bySlot.get(slot) ?? null };
  });
  const jewels = (stage.jewels ?? []).map((j): GearSlot => ({ key: slotKey(j.slotName, j.nodeId), slot: '', slotName: j.slotName, nodeId: j.nodeId, kind: 'jewel', item: j.item }));
  const known = new Set(jewels.map((j) => j.key));
  const free = sockets
    .filter((s) => s.is_jewel && !known.has(slotKey(s.slot_name, s.node_id)))
    .map((s): GearSlot => ({ key: slotKey(s.slot_name, s.node_id), slot: '', slotName: s.slot_name, nodeId: s.node_id ?? null, kind: 'jewel', item: null }));
  return [...worn, ...jewels, ...free];
}

// A new item keeps the slot the player picked, never the one picked by itself for the item before.
export function keepsPickedSlot(picked: string, auto: string, fits: readonly { pob_slot: string }[]): boolean {
  return picked !== auto && fits.some((s) => s.pob_slot === picked);
}
