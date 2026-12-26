// Which mods of a rare tablet start checked. Every tablet mod is tier 1, so this is a list per tablet, best first
// (trade prices of 22/12/2026 plus the author's choices). Pure: no Angular.
import type { StatFilter } from './interfaces';

export const MAX_TABLET_MODS = 3;

// Trade stat numbers: the same in every game language, singular or plural.
const EFFECTIVENESS = '2065500219';
const ITEM_RARITY = '2306002879';
const PACK_SIZE = '2017682521';
const RARE_MONSTERS = '3793155082';
const MONSTER_RARITY = '4142653832';
const EXPERIENCE = '57434274';
const WAYSTONES = '2777224821';
const ROGUE_EXILE = '3550168289';
const ROGUE_EXILE_CHANCE = '1352729973';
const RANDOM_MODIFIER = '588512487';
const UNIQUE_RARE_MODIFIER = '3371085671';

interface TabletMods {
  strong: readonly string[];
  // Only used when the tablet has no strong mod.
  weak: readonly string[];
}

export const TABLET_MODS: Readonly<Record<string, TabletMods>> = {
  'Ritual Tablet': {
    strong: [
      '4219853180', // Favours more likely to be Omens
      '120737942', // additional rerolls
      RANDOM_MODIFIER,
      '159726667', // more Tribute
      '1345835998', // cheaper to defer
      MONSTER_RARITY,
      PACK_SIZE,
    ],
    weak: [EFFECTIVENESS, EXPERIENCE, ITEM_RARITY],
  },
  'Breach Tablet': {
    strong: [
      '2778285247', // Hiveblood
      '472809816', // Wombgifts
      '3762913035', // rare monsters when stabilised
      EFFECTIVENESS,
      RANDOM_MODIFIER,
      UNIQUE_RARE_MODIFIER,
      EXPERIENCE,
      RARE_MONSTERS,
      MONSTER_RARITY,
    ],
    weak: ['2895378479' /* rare Breach monsters' effectiveness */, ITEM_RARITY],
  },
  'Delirium Tablet': {
    strong: [
      EFFECTIVENESS,
      '3962960008', // Unique Bosses
      '3836551197', // Simulacrum Splinters
      '551040294', // Fracturing Mirrors
      '900933517', // Mirror Shards
      RANDOM_MODIFIER,
      RARE_MONSTERS,
      '1769611692', // Deliriousness
      UNIQUE_RARE_MODIFIER,
    ],
    weak: [MONSTER_RARITY, ITEM_RARITY, EXPERIENCE],
  },
  'Abyss Tablet': {
    strong: [
      EFFECTIVENESS,
      '2890355696', // four additional Abysses
      RARE_MONSTERS,
      '2722831300', // Abyssal Depths
      RANDOM_MODIFIER,
      '243380454', // rare monsters from Abysses
      ROGUE_EXILE,
      '664606484', // effectiveness per closed Pit
      MONSTER_RARITY,
      UNIQUE_RARE_MODIFIER,
    ],
    weak: [ITEM_RARITY, '2789248444' /* Abyssal Modifiers */, '1710200734' /* Desecrated Currency */, '1070816711' /* one more Abyss */],
  },
  'Expedition Tablet': {
    strong: [
      '3653794255', // additional Verisium Remnant
      EFFECTIVENESS,
      RANDOM_MODIFIER,
      RARE_MONSTERS,
      '3871299443', // additional Runic Modifier
      EXPERIENCE,
      '2905096233', // Expedition monster rarity
      UNIQUE_RARE_MODIFIER,
    ],
    weak: [
      MONSTER_RARITY,
      '779964546', // duplicate Runic Monsters
      ITEM_RARITY,
      '2852112245', // Vaal Relics
      '181823691', // buried Strongboxes
      '1183698646', // bosses in ice
    ],
  },
  'Irradiated Tablet': {
    strong: [RANDOM_MODIFIER, EFFECTIVENESS, EXPERIENCE, ITEM_RARITY, WAYSTONES, UNIQUE_RARE_MODIFIER, ROGUE_EXILE, ROGUE_EXILE_CHANCE],
    weak: [MONSTER_RARITY, RARE_MONSTERS, PACK_SIZE],
  },
  'Overseer Tablet': {
    strong: [
      EFFECTIVENESS,
      '3119172063', // quantity from Map Bosses
      '3040603554', // Strongboxes
      '775597083', // Azmeri Spirits
      WAYSTONES,
      ROGUE_EXILE,
      RANDOM_MODIFIER,
      ITEM_RARITY,
      RARE_MONSTERS,
      UNIQUE_RARE_MODIFIER,
    ],
    weak: ['4255069232' /* rarity from Map Bosses */, '1457896329' /* Waystones from Map Bosses */, MONSTER_RARITY, '2839545956' /* Summoning Circle */],
  },
  'Temple Tablet': {
    strong: ['1940774881' /* additional Crystal */, EFFECTIVENESS, UNIQUE_RARE_MODIFIER, RANDOM_MODIFIER],
    // Cheap and expensive ones have these alike: they only keep the search from asking for every mod.
    weak: [EXPERIENCE, ITEM_RARITY, MONSTER_RARITY],
  },
};

const MOD_TAGS = new Set<StatFilter['tag']>(['explicit', 'fractured', 'crafted', 'desecrated']);
const statNumber = (s: StatFilter): string => /stat_(\d+)/.exec(s.tradeId)?.[1] ?? '';

// Nothing on the list: every mod stays checked, as before.
export function checkTabletMods(stats: readonly StatFilter[], base: string | null): StatFilter[] {
  const list = base ? TABLET_MODS[base] : undefined;
  if (!list) return [...stats];
  const isMod = (s: StatFilter): boolean => s.kind === 'stat' && !s.hidden && MOD_TAGS.has(s.tag);
  const pick = (ids: readonly string[]): StatFilter[] => ids.flatMap((id) => stats.filter((s) => isMod(s) && statNumber(s) === id)).slice(0, MAX_TABLET_MODS);
  const strong = pick(list.strong);
  const best = new Set(strong.length ? strong : pick(list.weak));
  if (!best.size) return [...stats];
  return stats.map((s) => (isMod(s) ? { ...s, enabled: best.has(s) } : s));
}
