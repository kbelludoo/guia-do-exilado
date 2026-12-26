// Which mods of a rare item start checked: a score from tier, kind of mod for that item, roll and a few always wanted ones. Pure: no Angular.
import type { StatFilter } from './interfaces';

// More filters than this leave few listings to compare.
export const MAX_CHECKED = 4;
export const MIN_SCORE = 3;
const TIER_POINTS = 2;
const ROLL_POINTS = 0.5;
const TAG_SHARE = [0.75, 0.5, 0.25];
const LONE_TAG_POINTS = 0.5;
// Each extra mod inside a total (three resistances are worth more than one).
const EXTRA_MOD_POINTS = 0.25;
// The last tier of a ladder this long is not worth a filter.
const LONG_LADDER = 4;
// Used when the Craft tables could not be read.
const USUAL_TIERS = 8;

type Weights = Readonly<Record<string, number>>;

const ATTACK_WEAPON: Weights = { Damage: 3, Critical: 3, Attack: 2, Physical: 2, Elemental: 2, Caster: 2, Speed: 2, Life: 1, Mana: -1, Defences: -1, Minion: -2 };
const CASTER_WEAPON: Weights = { Caster: 3, Critical: 3, Damage: 2, Elemental: 2, Speed: 2, Life: 1, Defences: 1, Mana: -1, Attack: -2, Minion: -2 };
const BODY: Weights = { Resistance: 3, Life: 2, Attribute: 1, Defences: 2, Mana: -1, Critical: -1, Minion: -2 };
const SHIELD: Weights = { Resistance: 3, Defences: 3, Life: 2, Attribute: 1, Mana: 1, Critical: -1, Attack: -1, Minion: -2 };

const BY_CLASS: Readonly<Record<string, Weights>> = {
  Amulets: { Gem: 3, Damage: 3, Critical: 2, Life: 2, Resistance: 2, Defences: 2, Attribute: 1, Mana: -1 },
  Rings: { Resistance: 3, Life: 3, Damage: 2, Critical: 2, Attribute: 1, Speed: 1, Mana: -1, Minion: -2 },
  Belts: BODY,
  Helmets: BODY,
  'Body Armours': BODY,
  Boots: { Speed: 3, Resistance: 2, Life: 2, Defences: 2, Attribute: 1, Mana: -1, Caster: -2, Minion: -2 },
  Gloves: { Damage: 3, Attack: 3, Critical: 2, Elemental: 2, Speed: 2, Life: 2, Resistance: 1, Defences: 1, Mana: -1, Minion: -2 },
  Quivers: { Damage: 3, Critical: 3, Attack: 2, Elemental: 2, Speed: 2, Life: 2, Resistance: 1, Mana: -1, Minion: -2 },
  Jewels: { Damage: 3, Critical: 3, Resistance: 2, Life: 2, Attribute: 1, Attack: 1, Speed: 1, Mana: -1, Minion: -1 },
  Sceptres: { Minion: 3, Aura: 3, Damage: 2, Resistance: 2, Attribute: 1, Mana: -1, Attack: -2 },
  Foci: CASTER_WEAPON,
  Wands: CASTER_WEAPON,
  Staves: CASTER_WEAPON,
  Shields: SHIELD,
  'Tower Shields': SHIELD,
  'Crest Shields': SHIELD,
  Targes: SHIELD,
  Bucklers: SHIELD,
};
const ATTACK_CLASSES = /^(Bows|Crossbows|Spears|Flails|Daggers|Claws|Quarterstaves|Talismans|Traps|(One|Two) Hand (Maces|Swords|Axes))$/;

// Worth it on any item, whatever the tags say.
const BONUS: [RegExp, number][] = [
  [/^# to level of all .*skills$/, 3],
  [/^# to spirit$/, 3],
  [/^#% increased spirit$/, 2],
  // The game copies this one without tags.
  [/^#% more spell damage$/, 3],
  [/rarity of items found/, 2],
  [/^# life regeneration per second$/, -2],
  [/leech(es)? .* as mana$/, -2],
  [/per enemy (hit|killed)/, -2],
  [/light radius/, -4],
];

export const weightsFor = (itemClass: string): Weights | null => BY_CLASS[itemClass] ?? (ATTACK_CLASSES.test(itemClass) ? ATTACK_WEAPON : null);

export interface ScoredMod {
  key: string;
  tags?: string;
  tier?: number;
  // How many tiers this mod has on this item; null = unknown.
  tiers: number | null;
  roll?: number;
}

function tagPoints(tags: string | undefined, weights: Weights): number {
  const names = (tags ?? '')
    .split(/[,—]/)
    .map((t) => t.trim())
    .filter((t) => t && !t.includes('%'));
  // Armour, evasion and energy shield are one kind of mod here.
  const kinds = new Set(names.map((t) => (/^(Armour|Evasion|Energy Shield)$/.test(t) ? 'Defences' : t)));
  const best = [...kinds].map((t) => weights[t] ?? 0).sort((a, b) => b - a);
  const points = TAG_SHARE.reduce((sum, share, i) => sum + (best[i] ?? 0) * share, 0);
  return best.length === 1 && best[0] >= 2 ? points + LONE_TAG_POINTS : points;
}

export function modScore(mod: ScoredMod, weights: Weights): number {
  const tiers = mod.tier ? Math.max(mod.tiers ?? USUAL_TIERS, mod.tier) : 1;
  if (mod.tier && mod.tiers && mod.tiers >= LONG_LADDER && mod.tier >= mod.tiers) return 0;
  const tier = mod.tier ? ((tiers - mod.tier + 1) / tiers) * TIER_POINTS : TIER_POINTS / 2;
  const roll = mod.roll === undefined ? ROLL_POINTS / 2 : ROLL_POINTS * mod.roll;
  const bonus = BONUS.reduce((sum, [re, points]) => (re.test(mod.key) ? sum + points : sum), 0);
  return tier + roll + bonus + tagPoints(mod.tags, weights);
}

// A total is worth its best mod plus a little for each other one.
export function totalScore(from: readonly StatFilter[]): number {
  const scores = from.map((s) => s.score ?? 0).filter((n) => n > 0);
  return scores.length ? Math.max(...scores) + (scores.length - 1) * EXTRA_MOD_POINTS : 0;
}

const ELEMENTAL_HIT = /^adds # to # (fire|cold|lightning) damage$/;
const DEFENCE = /^(#%? (increased|to) )(armour|evasion( rating)?|(maximum )?energy shield)(, evasion)?( and (evasion( rating)?|energy shield))?$/;

// The number of these mods is already inside a checked DPS or defence.
export function insideProperty(key: string, on: ReadonlySet<string>): boolean {
  const dps = on.has('dps');
  if (dps || on.has('pdps')) if (/^(#% increased|adds # to #) physical damage$/.test(key) || key === '#% increased attack speed') return true;
  if (dps && ELEMENTAL_HIT.test(key)) return true;
  if (on.has('spirit') && /^(# to|#% increased) spirit$/.test(key)) return true;
  // "increased maximum Energy Shield" is for the whole character, not in the number of the piece.
  return (on.has('ar') || on.has('ev') || on.has('es')) && DEFENCE.test(key) && key !== '#% increased maximum energy shield';
}

const MOD_TAGS = new Set<StatFilter['tag']>(['explicit', 'fractured', 'crafted', 'desecrated']);

// Checks the best mods and totals and leaves the rest off. Nothing good enough: stays as it was.
export function checkBest(stats: readonly StatFilter[]): StatFilter[] {
  const on = new Set(stats.flatMap((s) => (s.kind === 'prop' && s.enabled && s.propKey ? [s.propKey] : [])));
  const isTotal = (s: StatFilter): boolean => s.tag === 'pseudo' && s.enabled && s.score !== undefined;
  const isMod = (s: StatFilter): boolean => s.kind === 'stat' && !s.hidden && !!s.tradeId && MOD_TAGS.has(s.tag);
  // A hybrid mod with one line inside a DPS or defence is already counted.
  const counted = new Set(stats.filter((s) => insideProperty(s.key, on)).flatMap((s) => s.modsAt ?? []));
  // A line summed from several mods is counted only when all of them are.
  const isFree = (s: StatFilter): boolean => !insideProperty(s.key, on) && !(s.modsAt?.length && s.modsAt.every((at) => counted.has(at)));
  const free = new Set(stats.filter(isFree).map((s) => s.tradeId));
  const isFreeTotal = (s: StatFilter): boolean => isTotal(s) && (!s.sources || s.sources.some((id) => free.has(id)));
  const best = stats
    .filter((s) => (isFreeTotal(s) || (isMod(s) && isFree(s))) && (s.score ?? 0) >= MIN_SCORE)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    // One line per mod.
    .filter((s, i, all) => !all.slice(0, i).some((x) => x.modsAt?.some((at) => s.modsAt?.includes(at))))
    .slice(0, MAX_CHECKED);
  if (!best.length) return [...stats];
  const picked = new Set(best);
  // The lines of a total that got unchecked come back to the list.
  const kept = new Set(best.flatMap((s) => s.sources ?? []));
  const shown = new Set(stats.filter((s) => isTotal(s) && !picked.has(s)).flatMap((s) => s.sources ?? []).filter((id) => !kept.has(id)));
  return stats.map((s) => {
    if (picked.has(s)) return { ...s, enabled: true };
    if (isTotal(s)) return { ...s, enabled: false };
    return s.hidden && shown.has(s.tradeId) ? { ...s, hidden: undefined } : s;
  });
}
