// Texts live in i18n as start2.<slide>.title / .text and start2.<slide>.<point>.t / .d.
export interface SlidePoint {
  readonly id: string;
  readonly img?: string;
  // Round currency art gets a smaller, framed icon.
  readonly cur?: boolean;
}

export interface BeginnerSlide {
  readonly id: string;
  readonly topic: 'classes' | 'gems' | 'defences' | 'currency' | 'flasks';
  readonly art?: readonly string[];
  readonly points: readonly SlidePoint[];
  readonly goto?: { readonly route: string; readonly label: string };
}

const NINJA = (name: string): string => `icons/ninja/currency-${name}.png`;
const BASE = (name: string): string => `icons/bases/${name}.webp`;
const QUEST = (name: string): string => `icons/quest/${name}.webp`;

export const BEGINNER_SLIDES: readonly BeginnerSlide[] = [
  {
    id: 'classes',
    topic: 'classes',
    art: ['art/act-1.webp'],
    points: [{ id: 'style' }, { id: 'points' }, { id: 'respec' }],
  },
  {
    id: 'ascend',
    topic: 'classes',
    art: ['builds/lich.webp', 'builds/deadeye.webp', 'builds/martial-artist.webp', 'builds/tactician.webp'],
    points: [{ id: 'what' }, { id: 'trials' }, { id: 'wheel' }],
    goto: { route: '/ferramentas?tab=wheel', label: 'start2.ascend.go' },
  },
  {
    id: 'skill',
    topic: 'gems',
    points: [
      { id: 'uncut', img: QUEST('Uncut_Skill_Gem') },
      { id: 'level', img: 'icons/game/skill.png' },
      { id: 'quality', img: NINJA('gcp'), cur: true },
    ],
  },
  {
    id: 'support',
    topic: 'gems',
    points: [
      { id: 'uncut', img: QUEST('Uncut_Support_Gem') },
      { id: 'sockets', img: NINJA('lesser-jewellers-orb'), cur: true },
      { id: 'attr', img: 'icons/game/support.png' },
    ],
  },
  {
    id: 'spirit',
    topic: 'gems',
    points: [
      { id: 'uncut', img: QUEST('Uncut_Spirit_Gem') },
      { id: 'reserve', img: 'icons/game/spirit.png' },
    ],
  },
  {
    id: 'defence',
    topic: 'defences',
    points: [
      { id: 'armour', img: BASE('BodyStr01') },
      { id: 'evasion', img: BASE('BodyDex01') },
      { id: 'es', img: BASE('BodyInt01') },
    ],
  },
  {
    id: 'resist',
    topic: 'defences',
    points: [{ id: 'elemental', img: QUEST('Ruby_Ring') }, { id: 'chaos' }, { id: 'life' }],
  },
  {
    id: 'rarity',
    topic: 'currency',
    points: [
      { id: 'transmute', img: NINJA('transmute'), cur: true },
      { id: 'aug', img: NINJA('aug'), cur: true },
      { id: 'regal', img: NINJA('regal'), cur: true },
      { id: 'alch', img: NINJA('alch'), cur: true },
    ],
  },
  {
    id: 'valuable',
    topic: 'currency',
    points: [
      { id: 'exalted', img: NINJA('exalted'), cur: true },
      { id: 'chaos', img: NINJA('chaos'), cur: true },
      { id: 'divine', img: NINJA('divine'), cur: true },
      { id: 'vaal', img: NINJA('vaal'), cur: true },
    ],
  },
  {
    id: 'useful',
    topic: 'currency',
    points: [
      { id: 'wisdom', img: NINJA('wisdom'), cur: true },
      { id: 'artificer', img: NINJA('artificers'), cur: true },
      { id: 'scrap', img: NINJA('scrap'), cur: true },
      { id: 'whetstone', img: NINJA('whetstone'), cur: true },
    ],
  },
  {
    id: 'flasks',
    topic: 'flasks',
    points: [
      { id: 'life', img: BASE('FlaskLife01') },
      { id: 'mana', img: BASE('FlaskMana01') },
      { id: 'refill', img: 'icons/game/checkpoint.png' },
    ],
  },
  {
    id: 'charms',
    topic: 'flasks',
    points: [
      { id: 'thawing', img: BASE('ThawingCharm') },
      { id: 'stone', img: BASE('StoneCharm') },
      { id: 'ruby', img: BASE('RubyCharm') },
    ],
  },
];
