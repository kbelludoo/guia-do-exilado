// This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
// If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
// Rules engine from another project (NOTICE.md). App code stays out of this folder: see ../temple-engine.ts.

function room(name, description, tiers = [{}], links = [], upgrades = []) {
  return { name, max: tiers.length, description, tiers, links, upgrades }
}

export const biomes = ['Water', 'Mountain', 'Grass', 'Forest', 'Swamp', 'Desert']
export const rooms = {
  path: room('Path', 'Connects nearby rooms. Check the exits before placing it.'),
  garrison: room(
    'Garrison',
    'Adds monster packs. Place beside a Spymaster for Legion Barracks or a Synthflesh Lab for Transcendent Barracks.',
    [
      { packs: 8 },
      { packs: 12, normalEffect: 10 },
      { packs: 16, normalEffect: 15 },
      { packs: 20, normalEffect: 18 },
    ],
    ['commander', 'armoury', 'spymaster', 'synth'],
    ['commander', 'armoury'],
  ),
  commander: room(
    'Commander',
    'Makes rares tougher and improves their drops. Place two or three Garrisons or Transcendent Barracks next to it to raise its tier.',
    [{ rareEffect: 10 }, { rareEffect: 25 }, { rareEffect: 35 }, { rareEffect: 40 }],
    ['garrison', 'transcendent'],
    ['garrison', 'transcendent'],
  ),
  armoury: room(
    'Armoury',
    'Boosts humanoid monsters and upgrades Garrisons and Legion Barracks.',
    [{ humanoidEffect: 10 }, { humanoidEffect: 25 }, { humanoidEffect: 35 }, { humanoidEffect: 40 }],
    ['garrison', 'legion', 'smithy', 'alchemy'],
    ['smithy', 'alchemy'],
  ),
  smithy: room(
    'Smithy',
    'Raises chest rarity. At tier III or IV, take a Vaal Infuser to sell. Tier IV bosses drop extras. Crafting here risks corruption.',
    [{ chestRarity: 15 }, { chestRarity: 30 }, { chestRarity: 45 }, { chestRarity: 50 }],
    ['armoury', 'golem'],
    ['golem'],
  ),
  spymaster: room(
    'Spymaster',
    'Boosts Generators, both labs, Flesh Surgeons and Transcendent Barracks. Converts Garrisons into Legion Barracks.',
    [{ spyEffect: 8 }, { spyEffect: 15 }, { spyEffect: 22 }, { spyEffect: 25 }],
    ['garrison', 'legion'],
  ),
  legion: room(
    'Legion Barracks',
    'Adds rare monsters. A Garrison next to a Spymaster becomes Legion Barracks at tier II. It can’t connect to a Commander.',
    [{}, { rare: 25 }, { rare: 35 }, { rare: 40 }],
    ['armoury', 'spymaster', 'synth'],
    ['armoury'],
  ),
  synth: room(
    'Synthflesh Lab',
    'Increases experience from monsters and converts adjacent Garrisons into Transcendent Barracks.',
    [{ experience: 10 }, { experience: 20 }, { experience: 30 }, { experience: 35 }],
    ['garrison', 'legion', 'transcendent', 'surgeon'],
    ['surgeon'],
  ),
  transcendent: room(
    'Transcendent Barracks',
    'Adds magic monsters. A Garrison next to a Synthflesh Lab becomes Transcendent Barracks at tier II. It helps upgrade Commanders.',
    [{}, { magic: 25 }, { magic: 35 }, { magic: 40 }],
    ['synth', 'commander'],
  ),
  surgeon: room(
    'Flesh Surgeon',
    'Boosts unique monsters. Matches the highest adjacent Synthflesh Lab tier.',
    [{ uniqueEffect: 10 }, { uniqueEffect: 20 }, { uniqueEffect: 30 }, { uniqueEffect: 35 }],
    ['synth'],
    ['synth'],
  ),
  golem: room(
    'Golem Works',
    'Boosts Garrisons, Commanders, Armouries, Smithies and Legion Barracks.',
    [{ golemEffect: 8 }, { golemEffect: 15 }, { golemEffect: 22 }, { golemEffect: 25 }],
    ['smithy'],
  ),
  alchemy: room(
    'Alchemy Lab',
    'Monsters drop rarer items. Tier III adds gold. The tier IV boss drops extra Soul Cores, but the fight can cost you the Lab.',
    [{ rarity: 10 }, { rarity: 25 }, { rarity: 35, gold: 50 }, { rarity: 40, gold: 60 }],
    ['armoury', 'thaumaturge'],
    ['thaumaturge'],
  ),
  thaumaturge: room(
    'Thaumaturge',
    'Boosts Corruption Chambers, Treasure Vaults and the Sacrificial Chamber. Matches the adjacent Sacrificial Chamber’s tier.',
    [{ thaumEffect: 8 }, { thaumEffect: 15 }, { thaumEffect: 22 }, { thaumEffect: 25 }],
    ['alchemy', 'corruption', 'sacrifice', 'generator'],
    ['sacrifice'],
  ),
  corruption: room(
    'Corruption Chamber',
    'Gives rare monsters a chance to gain an extra modifier. Contains a Corruption Altar.',
    [{ rareMods: 10 }, { rareMods: 25 }, { rareMods: 35 }, { rareMods: 40 }],
    ['thaumaturge', 'sacrifice'],
    ['thaumaturge', 'sacrifice'],
  ),
  sacrifice: room(
    'Sacrificial Chamber',
    'Adds rare chests. Use a Sacrifice Room card to raise its tier.',
    [{ rareChests: 15 }, { rareChests: 30 }, { rareChests: 45 }, { rareChests: 50 }],
    ['generator', 'thaumaturge', 'corruption'],
  ),
  generator: room(
    'Generator',
    'Boosts constructs. Connected Paths carry power to nearby Smithies, Golem Works, Synthflesh Labs and Transcendent Barracks.',
    [{ constructEffect: 10 }, { constructEffect: 25 }, { constructEffect: 35 }, { constructEffect: 40 }],
    ['thaumaturge', 'sacrifice'],
    ['thaumaturge', 'sacrifice'],
  ),
  vault: room(
    'Treasure Vault',
    'Adds monster item rarity. Nearby rooms determine the chests. Opening the central vault costs the room.',
    [{ rarity: 25 }],
  ),
  sacrificial: room('Sacrifice Room', 'Removes an eligible room to upgrade the Sacrificial Chamber.'),
  architect: room("Architect's Chamber", 'Defeat the Architect to unlock the console for restricted rooms.'),
  access: room(
    'Royal Access Chamber',
    'Complete the ritual to open Atziri’s door at E1. Only connect this room when you can also reach E1.',
  ),
  reward: room(
    'Currency Vault',
    'Kishara’s Vault contains currency chests. Loot them as soon as you can reach them.',
  ),
  gems: room('Lineage Gems Vault', 'Vault of Reverence contains a Lineage Support Gem.'),
  augments: room('Augments Vault', 'Jiquani’s Vault contains a Rune Cache.'),
  tablets: room('Tablets Vault', 'Tablet Research Vault lets you corrupt a tablet.'),
  uniques: room('Ancient Reliquary Vault', 'Contains the unique item shown on the card.'),
  extraction: room('Extraction Chamber', 'Recover socketed augments by destroying an item.'),
  ...Object.fromEntries(
    biomes.map((biome) => [
      biome,
      room('Terraforming · ' + biome, 'The temple counts as a ' + biome + ' area.'),
    ]),
  ),
}

export const restricted = [
  'access',
  'reward',
  'gems',
  'augments',
  'tablets',
  'uniques',
  'extraction',
  ...biomes,
]
export const offered = Object.keys(rooms).filter(
  (id) => !restricted.includes(id) && !['legion', 'transcendent', 'architect', 'sacrificial'].includes(id),
)
export const medallionRooms = offered.filter((id) => id !== 'path' && id !== 'sacrifice')
