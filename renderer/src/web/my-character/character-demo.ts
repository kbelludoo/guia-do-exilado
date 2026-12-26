// Browser test only: #/meu-personagem?demo=1. Items and gems read from scripts/fixtures/follow/pob-zahduk.xml (active sets);
// the tree uses ids of passive-tree/tree-demo.ts, since the browser has no PoB2 tree.
import type { PobBuildData } from '../background/bridge';
import type { FollowGem, FollowGroup, CharacterStage, FollowItem } from '../../../../ipc/models';

const gem = (name: string, support = false, level: number | null = support ? 1 : 20): FollowGem => ({ name, support, level, gameId: '' });
const group = (...gems: FollowGem[]): FollowGroup => ({ label: '', enabled: true, gems });
const sup = (name: string) => gem(name, true);

const GROUPS: FollowGroup[] = [
  group(gem('Elemental Storm'), sup('Blind II'), sup('Cooldown Recovery II'), sup('Magnified Area II'), sup('Slow Potency'), sup('Execute III')),
  group(gem('Pinnacle of Power'), sup('Heightened Charges'), sup('Prolonged Duration II')),
  group(gem('Power Siphon', false, 18)),
  group(gem('Purity of Lightning', false, 17)),
  group(gem('Siphon Elements'), sup('Harmonic Remnants II'), sup('Remnant Potency I')),
  group(gem('Frost Bomb', false, 3), sup('Spell Cascade'), sup('Spell Echo'), sup('Overabundance I'), sup('Harmonic Remnants II'), sup('Short Fuse II')),
  group(gem('Mana Remnants', false, 19), sup('Remnant Potency I'), sup('Harmonic Remnants II'), sup("Khatal's Rejuvenation")),
  group(gem('Spell Totem', false, 19), sup("Dominus' Grasp"), gem('Arc'), sup("Sione's Temper"), sup("Dialla's Desire"), sup('Urgent Totems III')),
  group(gem('Explosive Transmutation'), sup("Morrigan's Insight"), sup('Spell Cascade'), sup('Physical Mastery'), sup('Rapid Casting II')),
  group(gem('Firestorm'), sup('Spell Cascade'), sup("Morgana's Tempest"), sup('Spell Echo'), sup('Unleash'), sup('Rapid Casting II')),
  group(gem('Archmage')),
  group(gem('Remnants of Kalguur'), sup('Harmonic Remnants II'), sup('Remnant Potency I')),
];

const ITEMS: FollowItem[] = [
  {
    slot: 'weapon',
    name: "Adonia's Ego",
    base: 'Siphoning Wand',
    rarity: 'unique',
    implicitCount: 5,
    mods: [
      '30% increased Mana Regeneration Rate',
      'Bonded: 16% increased Mana Cost Efficiency',
      '11% reduced Attribute Requirements',
      'Grants Skill: Level 18 Power Siphon',
      'Grants Skill: Pinnacle of Power',
      '+136 to maximum Mana',
      '+3 to Level of all Spell Skills',
      '28% increased Cast Speed',
      '-10% to all Elemental Resistances per Power Charge',
      '+1 to Maximum Power Charges',
    ],
  },
  {
    slot: 'offhand',
    name: 'Wrath Star',
    base: 'Shrine Sceptre',
    rarity: 'rare',
    implicitCount: 3,
    mods: [
      '15% increased Spirit',
      'Bonded: Minions have 30% increased Cooldown Recovery Rate for Command Skills',
      'Grants Skill: Level 17 Purity of Lightning',
      '59% increased Spirit',
      '+184 to maximum Mana',
      '+31 to Intelligence',
      '66% increased Mana Regeneration Rate',
      '55% increased Presence Area of Effect',
    ],
  },
  {
    slot: 'helmet',
    name: 'Grim Corona',
    base: 'Ancestral Tiara',
    rarity: 'rare',
    implicitCount: 3,
    mods: [
      '20% increased Armour, Evasion and Energy Shield',
      'Bonded: +20 to maximum Life',
      'Bonded: +20 to maximum Mana',
      '134% increased Energy Shield',
      '+34 to maximum Life',
      '15% increased Rarity of Items found',
      '+29% to Cold Resistance',
      '22.9 Life Regeneration per second',
      '+72 to maximum Energy Shield',
    ],
  },
  {
    slot: 'body',
    name: 'Victory Sanctuary',
    base: 'Vile Robe',
    rarity: 'rare',
    implicitCount: 3,
    mods: [
      '60% increased Armour, Evasion and Energy Shield',
      'Bonded: +60 to maximum Life',
      'Bonded: +60 to maximum Mana',
      '+89 to maximum Energy Shield',
      '108% increased Energy Shield',
      '30% reduced Attribute Requirements',
      '+37% to Fire Resistance',
      '+31% to Cold Resistance',
      '+29 to maximum Energy Shield',
      '42% increased Energy Shield',
    ],
  },
  {
    slot: 'gloves',
    name: 'Pain Knuckle',
    base: 'Vaal Gloves',
    rarity: 'rare',
    implicitCount: 3,
    mods: [
      '64% increased Armour, Evasion and Energy Shield',
      'Bonded: +64 to maximum Life',
      'Bonded: +64 to maximum Mana',
      '77% increased Energy Shield',
      '+60 to maximum Energy Shield',
      '+24% to Fire Resistance',
      '+29% to Lightning Resistance',
      '60% increased effect of Socketed Augment Items',
      '+119 to maximum Mana',
    ],
  },
  {
    slot: 'boots',
    name: 'Blood Span',
    base: 'Runeforged Daggerfoot Shoes',
    rarity: 'rare',
    implicitCount: 3,
    mods: [
      '18% increased Armour, Evasion and Energy Shield',
      'Bonded: +20 to maximum Life',
      'Bonded: +20 to maximum Mana',
      '80% increased Evasion and Energy Shield',
      '+124 to maximum Mana',
      '+38% to Fire Resistance',
      '+43% to Cold Resistance',
      '+37% to Lightning Resistance',
      '35% increased Movement Speed',
    ],
  },
  {
    slot: 'amulet',
    name: 'Demon Clasp',
    base: 'Gold Amulet',
    rarity: 'rare',
    implicitCount: 2,
    mods: [
      'Allocates Paragon',
      '17% increased Rarity of Items found',
      '+4 to Level of all Spell Skills',
      '42% increased Spell Damage',
      '+188 to maximum Mana',
      '18% increased Rarity of Items found',
      '35% increased Cast Speed',
      '+50 to Spirit',
    ],
  },
  {
    slot: 'ring1',
    name: 'Rapture Spiral',
    base: 'Mnemonic Ring',
    rarity: 'rare',
    implicitCount: 1,
    mods: [
      '8% increased maximum Mana',
      '44% increased effect of Arcane Surge on you',
      '24% increased Cast Speed',
      '+26 to Intelligence',
      '+23% to Chaos Resistance',
      '8% increased maximum Mana',
      '+133 to maximum Mana',
    ],
  },
  {
    slot: 'ring2',
    name: "Kalandra's Touch",
    base: 'Ring',
    rarity: 'unique',
    implicitCount: 0,
    mods: [
      'Reflects opposite Ring',
    ],
  },
  {
    slot: 'belt',
    name: 'Headhunter',
    base: 'Heavy Belt',
    rarity: 'unique',
    implicitCount: 2,
    mods: [
      '27% increased Stun Threshold',
      'Has 2 Charm Slots',
      '+48 to maximum Life',
      '+29 to Strength',
      '+37 to Dexterity',
      'When you kill a Rare monster, you gain its Modifiers for 60 seconds',
    ],
  },
  {
    slot: 'charm1',
    name: "Clinician's Silver Charm of the Eternal",
    base: "Clinician's Silver Charm of the Eternal",
    rarity: 'magic',
    implicitCount: 1,
    mods: [
      'Used when you are affected by a Slow',
      '35% increased Duration',
      '66% increased Charges gained',
    ],
  },
  {
    slot: 'charm2',
    name: "Experimenter's Thawing Charm of the Perpetual",
    base: "Experimenter's Thawing Charm of the Perpetual",
    rarity: 'magic',
    implicitCount: 1,
    mods: [
      'Used when you become Frozen',
      '36% increased Duration',
      '61% increased Charges gained',
    ],
  },
];

// Tree ids of tree-demo.ts: most of the sample build's last stage, with a few points of its own.
const TREE = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 100, 101, 102, 103, 104, 109, 110, 111, 112, 120, 121, 122, 129, 130, 131, 132, 139, 300, 301, 302];

export const DEMO_CHARACTER = { className: 'Sorceress', ascendancy: 'Stormweaver', level: 92 };

const DEMO_JEWEL: CharacterStage['jewels'][number] = {
  slotName: 'Jewel 7960',
  nodeId: 7960,
  item: { slot: 'jewel', name: 'Demo Eye', base: 'Sapphire', rarity: 'rare', implicitCount: 0, mods: ['14% increased Spell Damage', '9% increased maximum Mana'] } as never,
};

export function demoCharacterStage(): CharacterStage {
  return {
    id: 'character',
    title: '',
    level: null,
    levelFrom: null,
    act: null,
    userLevel: null,
    groups: GROUPS,
    tree: { version: 'demo', classId: 2, ascendClassId: 1, nodes: TREE, int: [101] },
    items: ITEMS,
    jewels: [DEMO_JEWEL],
    otherWeapons: [],
    notes: '',
  };
}

// The same character in the shape the comparison reads.
export function demoCharacterData(): PobBuildData {
  const s = demoCharacterStage();
  const t = s.tree!;
  return {
    profileId: 'character',
    name: '',
    meta: { className: DEMO_CHARACTER.className, ascendClassName: DEMO_CHARACTER.ascendancy, level: DEMO_CHARACTER.level, targetVersion: '' },
    skillSets: [
      {
        id: 1,
        title: '',
        active: true,
        groups: s.groups.map((g) => ({
          label: g.label,
          enabled: g.enabled,
          slot: '',
          source: '',
          gems: g.gems.map((x) => ({ name: x.name, support: x.support, enabled: true, level: x.level, quality: 0, gemId: '' })),
        })),
      },
    ],
    treeSpecs: [{ id: 1, title: '', active: true, treeVersion: 'demo', classId: t.classId ?? 2, ascendClassId: t.ascendClassId ?? 1, nodes: t.nodes }],
  };
}
