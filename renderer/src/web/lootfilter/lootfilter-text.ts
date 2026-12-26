import type { LootfilterIntent, LootfilterStyle } from '../background/bridge';

const CLASS_ICONS: [RegExp, string][] = [
  [/body armour/i, 'armour'],
  [/helmet/i, 'helmet'],
  [/glove/i, 'glove'],
  [/boot/i, 'boot'],
  [/buckler|shield|targe/i, 'buckler'],
  [/foci|focus/i, 'focus'],
  [/quiver/i, 'quiver'],
  [/wand/i, 'wand'],
  [/sceptre/i, 'sceptre'],
  [/axe/i, 'axe'],
  [/mace/i, 'mace'],
  [/spear/i, 'spear'],
  [/claw/i, 'claw'],
  [/dagger/i, 'dagger'],
  [/flail/i, 'flail'],
  [/crossbow/i, 'crossbow'],
  [/bow/i, 'bow'],
  [/quarterstaff|quarterstaves/i, 'qstaff'],
  [/staff|staves/i, 'staff'],
  [/talisman/i, 'talisman'],
  [/trap/i, 'trap'],
  [/belt/i, 'belt'],
  [/jewel/i, 'diamond'],
  [/ring|amulet/i, 'gem'],
  [/gem/i, 'gem'],
  [/currency/i, 'coins'],
  [/waystone|map/i, 'map'],
  [/relic/i, 'library'],
  [/socket|rune/i, 'spark'],
  [/flask|charm/i, 'drop'],
];

export function classIcon(classes: readonly string[]): string {
  for (const c of classes) for (const [re, icon] of CLASS_ICONS) if (re.test(c)) return icon;
  return 'bag';
}

export const tierId = (t: { type: string; tier: string }) => `${t.type}|${t.tier}`;

export function tierName(type: string, tier: string): string {
  const sub = type.split('->').slice(1).join(' › ');
  return sub ? `${sub} › ${tier}` : tier;
}

function lookChangeKey(action: string, values: string[]): string {
  switch (action) {
    case 'SetTextColor':
      return 'lf.chg.textColor';
    case 'SetBorderColor':
      return 'lf.chg.borderColor';
    case 'SetBackgroundColor':
      return 'lf.chg.backgroundColor';
    case 'SetFontSize':
      return values.length ? 'lf.chg.fontSize' : 'lf.chg.look';
    case 'PlayEffect':
      return !values.length || values[0] === 'None' ? 'lf.chg.beamOff' : 'lf.chg.beam';
    case 'MinimapIcon':
      return !values.length || values[0] === '-1' ? 'lf.chg.iconOff' : 'lf.chg.icon';
    default:
      return 'lf.chg.look';
  }
}

// A condition of an earlier rule, as a sentence key. The campaign ends at area level 64.
export function situationOf(w: { key: string; op: string; value: number }): { key: string; n: number } {
  const upTo = w.op === '<=' || w.op === '<';
  const from = w.op === '>=' || w.op === '>';
  const not = w.op === '!=' || w.op === '!';
  const n = w.op === '<' ? w.value - 1 : w.op === '>' ? w.value + 1 : w.value;
  const side = upTo ? 'UpTo' : from ? 'From' : not ? 'Not' : 'Exact';
  if (w.key === 'StackSize') return { key: 'lf.ov.stack' + side, n };
  return { key: upTo && n === 64 ? 'lf.ov.campaign' : 'lf.ov.area' + side, n };
}

export function describeIntent(i: LootfilterIntent): { key: string; params: Record<string, string> } {
  switch (i.type) {
    case 'set-visibility':
      return { key: i.visibility === 'Hide' ? 'lf.chg.hide' : 'lf.chg.show', params: {} };
    case 'set-enabled':
      return { key: i.enabled ? 'lf.chg.on' : 'lf.chg.off', params: {} };
    case 'move-base':
      return { key: 'lf.saidMove', params: {} };
    case 'remove-base':
      return { key: 'lf.saidRemove', params: {} };
    case 'add-base':
      return { key: 'lf.saidAdd', params: {} };
    case 'set-threshold':
      return { key: 'lf.chg.threshold', params: { cond: i.condition, op: i.operator, value: String(i.value) } };
    case 'set-action':
      return { key: lookChangeKey(i.action, i.values), params: { value: i.values[0] ?? '' } };
    case 'set-sound':
      if (!i.sound) return { key: 'lf.chg.soundOff', params: {} };
      return i.sound.kind === 'game'
        ? { key: 'lf.chg.soundGame', params: { n: String(i.sound.id), vol: String(i.sound.volume) } }
        : { key: 'lf.chg.soundCustom', params: { file: i.sound.file, vol: String(i.sound.volume) } };
  }
}

export const GAME_SOUNDS = Array.from({ length: 16 }, (_, i) => i + 1);
// Only the sounds the community already knows by name; the others are just "Sound N".
export const NAMED_SOUNDS = new Set([1, 2, 3, 5, 6]);
// Same three steps as the Exile-UI volume buttons; the game goes up to 300.
export const VOLUMES = [100, 200, 300] as const;
export const DEFAULT_VOLUME = 300;

const rgba = (c: number[] | undefined, fallback: string) =>
  c && c.length >= 3 ? `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c.length > 3 ? (c[3] / 255).toFixed(2) : 1})` : fallback;

export function lookOf(style: LootfilterStyle): Record<string, string> {
  return {
    color: rgba(style.text, '#c8c8c8'),
    background: rgba(style.background, 'rgba(0, 0, 0, 0.7)'),
    'border-color': rgba(style.border, 'transparent'),
  };
}

// The game goes from 18 to 45; the app only uses its own text sizes.
export function sizeClass(style: LootfilterStyle): string {
  const s = style.fontSize ?? 32;
  if (s <= 24) return 'fs-xs';
  if (s <= 32) return 'fs-sm';
  if (s <= 38) return 'fs-md';
  if (s <= 42) return 'fs-lg';
  return 'fs-xl';
}

export const GAME_COLORS: Record<string, string> = {
  Red: '#ff4a3d',
  Green: '#55d66b',
  Blue: '#4f8dff',
  Brown: '#a8743f',
  White: '#f2f2f2',
  Yellow: '#ffd84a',
  Cyan: '#45e0e6',
  Grey: '#9a9a9a',
  Orange: '#ff9a3c',
  Pink: '#ff6fb5',
  Purple: '#b26bff',
};
