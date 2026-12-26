import type { HotkeyId } from '../ui/hotkey-state';

// Big cards on the Start here page and at the top of "Hotkeys"; not repeated in the groups below.
export const TOP_HOTKEYS: readonly HotkeyId[] = ['priceLocked', 'omnikey', 'regexMenu', 'toggleHud', 'passiveTree'];

export interface HotkeyRow {
  // i18n key: the row name on screen. Two keys on one row are a pair (previous/next, up/down).
  label: string;
  keys: readonly HotkeyId[];
}

export interface HotkeyGroup {
  id: string;
  // Read inside an open overlay: one key, no modifiers.
  single?: true;
  rows: readonly HotkeyRow[];
}

const one = (...ids: HotkeyId[]): HotkeyRow[] => ids.map((id) => ({ label: 'help.hk.' + id, keys: [id] }));
const buyer = (id: HotkeyId, name: string): HotkeyRow => ({ label: 'help.buyer.' + name, keys: [id] });
const pair = (name: string, a: HotkeyId, b: HotkeyId): HotkeyRow => ({ label: 'help.pair.' + name, keys: [a, b] });

// One list per column; with the cards above, every key of the config but rewardsScan (Settings only) appears once (scripts/test-help.mjs).
export const HOTKEY_COLUMNS: readonly (readonly HotkeyGroup[])[] = [
  [
    { id: 'items', rows: one('priceCheck', 'pobCompare', 'macroMenu', 'hideout') },
    { id: 'build', rows: one('followBuild', 'runeshape') },
    { id: 'stream', rows: one('whiteboard') },
  ],
  [
    { id: 'campaign', rows: one('openGuide', 'guideHold', 'zoneLayouts', 'next', 'prev', 'pause') },
    { id: 'overlay', single: true, rows: [pair('gems', 'gemSetPrev', 'gemSetNext'), pair('tree', 'treePrev', 'treeNext'), pair('zoom', 'treeZoomOut', 'treeZoomIn')] },
  ],
  [
    { id: 'trade', rows: one('stashPrices', 'liveSearch') },
    {
      id: 'buyer',
      rows: [buyer('lastWhisperInvite', 'invite'), buyer('lastWhisperTrade', 'trade'), buyer('lastWhisperHideout', 'hideout'), buyer('lastWhisperThanks', 'thanks')],
    },
    { id: 'move', single: true, rows: [pair('vertical', 'treeUp', 'treeDown'), pair('horizontal', 'treeLeft', 'treeRight')] },
  ],
];

const keysOf = (groups: readonly HotkeyGroup[]): HotkeyId[] => groups.flatMap((g) => g.rows.flatMap((r) => r.keys));
export const LISTED_HOTKEYS: readonly HotkeyId[] = [...TOP_HOTKEYS, ...keysOf(HOTKEY_COLUMNS.flat())];
// Keys that work over the game, without the ones read inside an open overlay.
export const GAME_HOTKEYS: readonly HotkeyId[] = [...TOP_HOTKEYS, ...keysOf(HOTKEY_COLUMNS.flat().filter((g) => !g.single))];

// Windows reports a refused key the way Electron names it; the config may differ in case.
export function hasConflict(key: string, conflicts: readonly string[]): boolean {
  const k = key.toLowerCase();
  return !!k && conflicts.some((c) => c.toLowerCase() === k);
}

export const SETTINGS_KEY_ROUTE = '/configuracoes?s=interface';

// Where to change a refused key: its row in Help, or Settings for the one that is only there.
export function refusedKey(hotkeys: Readonly<Record<HotkeyId, string>>, conflicts: readonly string[]): { id?: HotkeyId; route?: string } {
  const id = LISTED_HOTKEYS.find((x) => hasConflict(hotkeys[x] ?? '', conflicts));
  if (id) return { id };
  return hasConflict(hotkeys.rewardsScan ?? '', conflicts) ? { route: SETTINGS_KEY_ROUTE } : {};
}
