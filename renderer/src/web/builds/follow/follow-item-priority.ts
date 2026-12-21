// Pure upgrade priority ranking for followed build items (no Angular deps so Node tests import it directly).
import type { FollowItem } from '../../../../../ipc/models';

export type PriorityTier = 1 | 2 | 3;

export interface ItemPriority {
  tier: PriorityTier;
  score: number;
  reasonKey: string;
  reasonParam?: string;
}

const RE_SKILL_LEVEL = /\+?(\d+)\s+to\s+level\s+of\s+(?:all\s+)?[\w\s]*skills/i;
const RE_SPIRIT = /\+?\d+\s+to\s+spirit\b/i;
const RE_MOVE_SPEED = /increased\s+movement\s+speed/i;
const RE_OFFENSE = /increased\s+(?:physical|elemental|spell|minion|chaos|attack|fire|cold|lightning|projectile)\s+damage|adds\s+\d+|attack\s+speed|cast\s+speed|critical\s+(?:hit|damage)/i;
const RE_RES = /to\s+(?:all\s+elemental|fire|cold|lightning|chaos)\s+resistance/i;
const RE_LIFE_ES = /maximum\s+life|energy\s+shield|evasion|armour/i;

export function itemPriority(item: FollowItem, isNew: boolean): ItemPriority {
  const slot = String(item.slot || '').toLowerCase();
  const rarity = String(item.rarity || '').toLowerCase();
  const mods = Array.isArray(item.mods) ? item.mods : [];
  const modsText = mods.join('\n');
  const isUtility = slot.startsWith('flask') || slot.startsWith('charm');

  const skillMatch = RE_SKILL_LEVEL.exec(modsText);
  const hasSpirit = RE_SPIRIT.test(modsText);
  const hasMoveSpeed = RE_MOVE_SPEED.test(modsText);
  const hasOffense = RE_OFFENSE.test(modsText);
  const hasRes = RE_RES.test(modsText);
  const hasLifeEs = RE_LIFE_ES.test(modsText);

  let out: ItemPriority;
  if (isUtility) {
    out = rarity === 'unique'
      ? { tier: 2, score: 58, reasonKey: 'follow.items.prio.unique' }
      : { tier: 3, score: 20, reasonKey: 'follow.items.prio.utility' };
  } else if (rarity === 'unique') {
    const coreSlot = slot === 'weapon' || slot === 'offhand' || slot === 'body' || slot === 'amulet';
    out = { tier: 1, score: coreSlot ? 115 : 100, reasonKey: 'follow.items.prio.unique' };
  } else if (skillMatch) {
    const coreSlot = slot === 'weapon' || slot === 'offhand' || slot === 'amulet' || slot === 'helmet';
    out = { tier: 1, score: coreSlot ? 98 : 92, reasonKey: 'follow.items.prio.skills', reasonParam: `+${skillMatch[1]}` };
  } else if (slot === 'weapon') {
    out = { tier: 1, score: 88, reasonKey: 'follow.items.prio.weapon' };
  } else if (slot === 'boots' && hasMoveSpeed) {
    out = { tier: 1, score: 86, reasonKey: 'follow.items.prio.moveSpeed' };
  } else if (hasSpirit && (slot === 'body' || slot === 'amulet' || slot === 'offhand')) {
    out = { tier: 1, score: 85, reasonKey: 'follow.items.prio.spirit' };
  } else if (hasSpirit) {
    out = { tier: 2, score: 74, reasonKey: 'follow.items.prio.spirit' };
  } else if (hasOffense) {
    out = { tier: 2, score: 72, reasonKey: 'follow.items.prio.damage' };
  } else if (hasLifeEs && hasRes) {
    out = { tier: 2, score: 66, reasonKey: 'follow.items.prio.lifeRes' };
  } else if (hasRes) {
    out = { tier: 2, score: 62, reasonKey: 'follow.items.prio.res' };
  } else if (hasLifeEs) {
    out = { tier: 2, score: 60, reasonKey: 'follow.items.prio.defense' };
  } else if (mods.length > 0 || item.base) {
    out = { tier: 2, score: 50, reasonKey: 'follow.items.prio.core' };
  } else {
    out = { tier: 3, score: 25, reasonKey: 'follow.items.prio.utility' };
  }

  return isNew ? out : { ...out, score: out.score - 15 };
}
