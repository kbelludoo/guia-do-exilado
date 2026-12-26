export const SEARCH_LIMIT = 250;

export function savedIcon(name: string): string {
  const n = name.toLowerCase();
  if (/bota|boot|moviment|movement|speed/.test(n)) return 'route';
  if (/resist|armou?r|armadura|escudo|shield|defes/.test(n)) return 'shield';
  if (/vida|life|heart/.test(n)) return 'heart';
  if (/mana|spirit|esp[ií]rito/.test(n)) return 'drop';
  if (/gema|gem|n[ií]vel|level|skill|habilidade/.test(n)) return 'gem';
  if (/arma|weapon|bow|arco|sword|espada|dano|damage|adaga|dagger|crossbow|besta|spear|lança/.test(n)) return 'sword';
  return 'bookmark';
}

export const CLASS_ICON: Record<string, string> = {
  helmets: 'helmet',
  body: 'armour',
  gloves: 'glove',
  boots: 'boot',
  shields: 'shield',
  tower: 'shield',
  crest: 'shield',
  targes: 'shield',
  bucklers: 'buckler',
  foci: 'focus',
  quivers: 'quiver',
  wands: 'wand',
  sceptres: 'sceptre',
  swords1: 'sword',
  axes1: 'axe',
  maces1: 'mace',
  spears: 'spear',
  claws: 'claw',
  daggers: 'dagger',
  flails: 'flail',
  bows: 'bow',
  crossbows: 'crossbow',
  staves: 'staff',
  qstaves: 'qstaff',
  swords2: 'swords',
  axes2: 'axe',
  maces2: 'mace',
  talismans: 'talisman',
  traps: 'trap',
  amulets: 'amuletIc',
  rings: 'ringIc',
  belts: 'belt',
};

// A typical base of each class, for its picture (Claws has none in the game data yet, so it keeps the drawn icon).
export const CLASS_ITEM: Record<string, string> = {
  helmets: 'Warded Helm',
  body: 'Runeforged Scale Mail',
  gloves: 'Steelmail Gauntlets',
  boots: 'Bastion Sabatons',
  shields: 'Vaal Tower Shield',
  tower: 'Rampart Tower Shield',
  crest: 'Sigil Crest Shield',
  targes: 'Mosaic Targe',
  bucklers: 'Runeforged Edged Buckler',
  foci: 'Runeforged Plumed Focus',
  quivers: 'Serrated Quiver',
  wands: 'Frigid Wand',
  sceptres: 'Clasped Sceptre',
  swords1: 'Gothic Sword',
  axes1: 'Sacrificial Axe',
  maces1: 'Structured Hammer',
  spears: 'Runeforged Hunting Spear',
  daggers: 'Hexed Blade',
  flails: 'Ring Flail',
  bows: 'Runeforged Warden Bow',
  crossbows: 'Runemastered Tense Crossbow',
  staves: 'Paralysing Staff',
  qstaves: 'Runeforged Gothic Quarterstaff',
  swords2: 'Hungering Longsword',
  axes2: 'Jagged Greataxe',
  maces2: 'Runeforged Studded Greatclub',
  talismans: 'Runemastered Nettle Talisman',
  traps: 'Jaw Trap',
  amulets: 'Lament Amulet',
  rings: 'Iron Ring',
  belts: 'Utility Belt',
};

export const GROUP_ICON: Record<string, string> = {
  damage: 'swords',
  defmods: 'heart',
  res: 'shield',
  speed: 'bolt',
  skills: 'gem',
  attr: 'dumbbell',
  other: 'spark',
  rarity: 'diamond',
  defence: 'layers',
  props: 'sliders',
  move: 'steps',
};
