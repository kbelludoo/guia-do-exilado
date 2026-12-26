import { Injectable, signal } from '@angular/core';
import { bridge } from './bridge';
import type { AppConfig } from './models';
import { osLang, seedName, seedTexts, seedsInGame, translateDefaults, vendorCategory } from './default-names';
import { refreshSavedSearches } from '../stash-search/vendor-regex-recover';

const SEED_IDS = ['seed-ms', 'seed-res', 'seed-life', 'seed-lvl'];

/** Config format version; goes up when a default changes and needs migration. */
const CONFIG_VERSION = 23;

export const APP_SCALE_DEFAULT = 1;

const DEFAULT_CONFIG: AppConfig = {
  version: CONFIG_VERSION,
  log: { file: null, character: '' },
  guide: { style: 'complete', autoAdvance: true },
  timer: { enabled: true, autoStart: true },
  hud: { enabled: true, locked: true, onlyWithGame: true, opacity: 0.94, showTimers: true, hideOutsideCampaign: true, scale: 1, sizes: { hud: 1, alarm: 1, note: 1, price: 1, compare: 1, layouts: 1, gems: 1, tree: 1, stash: 1, runes: 1, follow: 1, notice: 1, live: 1, castles: 1, treq: 1 }, layout: 'panel' },
  hotkeys: { prev: '', next: '', pause: '', toggleHud: 'Alt+H', guideHold: 'Escape', openGuide: '', omnikey: 'Capslock', hideout: 'F5', macroMenu: 'F3', regexMenu: 'F6', priceCheck: 'Ctrl+D', priceLocked: 'Ctrl+Alt+D', pobCompare: 'Ctrl+Shift+C', zoneLayouts: 'Alt+L', passiveTree: 'Alt+T', stashPrices: 'F7', runeshape: 'F9', followBuild: 'Alt+B', liveSearch: 'F8', gemSetPrev: 'Q', gemSetNext: 'E', treePrev: 'Q', treeNext: 'E', treeZoomIn: '=', treeZoomOut: '-', treeUp: 'Up', treeDown: 'Down', treeLeft: 'Left', treeRight: 'Right', lastWhisperInvite: '', lastWhisperTrade: '', lastWhisperHideout: '', lastWhisperThanks: '', whiteboard: '', rewardsScan: '' },
  layouts: { enabled: true, pos: null, pinned: false },
  // New sections and keys need no migration: merge() fills them in.
  // --- slot: anoints ---
  anoints: { sortDesc: false },

  // --- slot: gems ---
  gems: { enabled: true, pos: null, pinned: false },

  // --- slot: tree ---
  tree: { enabled: true, pos: null, scale: 1, opacity: 0.8, follow: true, pinned: false },

  // --- slot: stash ---
  stash: { enabled: true, tab: 'currency1', min: 1, offsetX: 0, offsetY: 0, folders: {} },

  // --- slot: runes ---
  runes: { enabled: true, pos: null, pinned: false },
  // --- slot: rewards ---
  rewardsScan: { enabled: false, minExalted: 50 },
  // --- slot: follow ---
  follow: { enabled: true, activeId: '', notify: true, pos: null, pinned: false },
  // --- slot: live ---
  live: { card: true, sound: true, volume: 0.6, pos: null, pinned: false },
  // --- slot: whiteboard ---
  whiteboard: { enabled: true, color: '#ff9b4a', width: 5, medalAt: null, collapsed: false },
  // --- slot: castles ---
  castles: { account: '', league: '', card: false, notifyAttack: true, notifyLost: true, follow: [], faction: '', pos: null, pinned: false },
  // --- slot: vaal temple ---
  temple: { current: null, saved: [], run: null },
  // --- slot: treq ---
  tradeRequests: { card: true, notify: true, sound: true, waitText: '', thanksText: '', pos: null, pinned: false },
  // --- slot: sessions ---
  sessions: { summary: true, idleMin: 30 },
  // --- slot: display ---
  display: { ultrawide: 'auto' },

  price: { enabled: true, league: '', statRange: 10, exact: true, listing: 'securable', coreCurrency: 'exalted', showSeller: false, accountName: '', bestMods: true, defaultAll: false, restoreClipboard: false },
  pob: { enabled: false, pobPath: '', activeProfileId: '', profiles: [], overlayPosition: 'cursor' },
  character: { profileId: '', pastedAt: 0, level: null, className: '', ascendancy: '', sourceUrl: '' },
  macros: {
    items: [
      { id: 'm-hideout', label: 'Hideout', command: '/hideout' },
      { id: 'm-exit', label: 'Sair para a seleção', command: '/exit' },
      { id: 'm-dnd', label: 'Não perturbe', command: '/dnd' },
      { id: 'm-afk', label: 'AFK', command: '/afk' },
      { id: 'm-played', label: 'Tempo jogado', command: '/played' },
      { id: 'm-deaths', label: 'Mortes', command: '/deaths' },
    ],
  },
  itemInfo: { enabled: true, omnikey: true, tiers: true },
  updates: { autoCheck: true },
  ui: { lang: 'pt-BR', gameNames: 'en', appScale: APP_SCALE_DEFAULT, welcomed: false },
  window: { escMenu: true, startMinimized: false, disableGpu: false },
  obs: { enabled: false, port: 47631, key: '' },
  mapInfo: { enabled: true, ranks: {}, hidden: {}, profile: 'Padrão', profiles: {}, interest: { 'p-rarity': 3, 'p-monsterRarity': 2, 'p-pack': 2 }, mins: {}, farmProfile: 'Currency', farmProfiles: {} },
  regex: { saved: [], seeded: false, quick: { onlyFavorites: true, closeAfter: true, remember: true } },
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

// A null default (positions, log file) takes any value; finite numbers only, since NaN breaks the sliders.
function sameType(base: unknown, v: unknown): boolean {
  if (base === null || base === undefined) return true;
  if (Array.isArray(base)) return Array.isArray(v);
  if (typeof base === 'number') return typeof v === 'number' && Number.isFinite(v);
  return typeof v === typeof base;
}

// A hand-edited file can hold anything: a value with the wrong type falls back to the default instead of crashing later.
function merge<T>(base: T, over: unknown): T {
  if (!isPlainObject(base)) return sameType(base, over) ? (over as T) : base;
  if (!isPlainObject(over)) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? merge(base[k], v) : v;
  return out as T;
}

export const OVERLAY_SCALE_MIN = 0.6;
export const OVERLAY_SCALE_MAX = 2;

// Same limits as main/src/windowing/zoom.cjs.
export const OVERLAY_SIZE_MIN = 0.6;
export const OVERLAY_SIZE_MAX = 2;

function clampOverlaySize(v: number): number {
  return Math.max(OVERLAY_SIZE_MIN, Math.min(OVERLAY_SIZE_MAX, v));
}

export function clampOverlayScale(v: number): number {
  return Math.max(OVERLAY_SCALE_MIN, Math.min(OVERLAY_SCALE_MAX, Number.isFinite(v) && v > 0 ? v : 1));
}

// Overlay 100% grew by `factor`: adjusted sizes keep their look; the general or the own size, never both.
function rescaleOverlays(cfg: AppConfig, factor: number): AppConfig {
  const rescale = (v: number) => Math.round((v / factor) * 20) / 20;
  const oldScale = Number(cfg.hud?.scale ?? 1);
  const sizes: Record<string, number> = { ...(cfg.hud?.sizes ?? {}) };
  let scale = Number.isFinite(oldScale) && oldScale > 0 ? oldScale : 1;
  if (scale !== 1) scale = clampOverlayScale(rescale(scale));
  else {
    for (const [k, old] of Object.entries(sizes)) {
      const n = Number(old);
      if (Number.isFinite(n) && n > 0 && n !== 1) sizes[k] = clampOverlaySize(rescale(n));
    }
  }
  return { ...cfg, hud: { ...cfg.hud, scale, sizes: sizes as AppConfig['hud']['sizes'] } };
}

// The farm stars are the player's own list: the saved one replaces the default instead of merging.
export function defaultHotkeys(): AppConfig['hotkeys'] {
  return { ...DEFAULT_CONFIG.hotkeys };
}

function withDefaults(stored: unknown): AppConfig {
  const cfg = merge(structuredClone(DEFAULT_CONFIG), stored ?? {});
  const interest = isPlainObject(stored) && isPlainObject(stored['mapInfo']) ? stored['mapInfo']['interest'] : undefined;
  return isPlainObject(interest) ? { ...cfg, mapInfo: { ...cfg.mapInfo, interest: { ...(interest as Record<string, number>) } } } : cfg;
}

const seedsFollowGame = (cfg: AppConfig): AppConfig => ({ ...cfg, regex: { ...cfg.regex, saved: seedsInGame(cfg.regex.saved, cfg.ui.gameNames === 'pt' ? 'pt' : 'en') } });

// An overlay still opens, with the defaults filled in, if the main window never answers.
const CONVERT_WAIT_MS = 15_000;
const isConverted = (c: Partial<AppConfig> | null): boolean => Number(c?.version) >= CONFIG_VERSION && !!c?.ui?.lang && !!c?.regex?.seeded;

@Injectable({ providedIn: 'root' })
export class ConfigService {
  readonly config = signal<AppConfig>(structuredClone(DEFAULT_CONFIG));
  readonly loaded = signal(false);

  // Main window and overlays open together: only the main one converts and saves an old config.
  async load(convert = true): Promise<void> {
    if (!convert) return this.waitConverted();
    const stored = await bridge.config.get();
    let cfg = withDefaults(stored);
    if (!stored?.ui?.lang) {
      // 1st launch follows the Windows language; old configs without a language stay in Portuguese.
      const first = !stored || Object.keys(stored).length === 0;
      cfg = { ...cfg, ui: { ...cfg.ui, lang: first ? osLang() : 'pt-BR' } };
      cfg = translateDefaults(cfg, cfg.ui.lang);
    }
    if ((cfg.version ?? 1) < 2) {
      // v2: omnikey on by default, on CapsLock.
      cfg = { ...cfg, version: 2, hotkeys: { ...cfg.hotkeys, omnikey: cfg.hotkeys.omnikey || 'Capslock' }, itemInfo: { ...cfg.itemInfo, omnikey: true } };
    }
    if ((cfg.version ?? 1) < 3) {
      // v3: the "English + Portuguese" option was removed.
      const gn = (cfg.ui?.gameNames as string) === 'pt' ? 'pt' : 'en';
      cfg = { ...cfg, version: 3, ui: { ...cfg.ui, gameNames: gn } };
    }
    if ((cfg.version ?? 1) < 4) {
      // v4: default hotkeys F5 (hideout) and F3 (macro menu), keeping the player's choices.
      cfg = { ...cfg, version: 4, hotkeys: { ...cfg.hotkeys, hideout: cfg.hotkeys.hideout || 'F5', macroMenu: cfg.hotkeys.macroMenu || 'F3' } };
    }
    if ((cfg.version ?? 1) < 5) {
      // v5: farm interest per mod, starting with the Currency template.
      cfg = { ...cfg, version: 5, mapInfo: { ...cfg.mapInfo, interest: { '001': 2, '002': 2, '005': 2 }, farmProfile: 'Currency' } };
    }
    if ((cfg.version ?? 1) < 6) {
      // v6: rarity, quantity, pack size and waystones are waystone properties, not mods.
      const move: Record<string, string> = { '002': 'p-rarity', '001': 'p-quantity', '005': 'p-pack', '202': 'p-waystones' };
      const fix = (interest: Record<string, number> = {}, mins: Record<string, number> = {}) => {
        const out = { ...interest };
        for (const [from, to] of Object.entries(move)) if (out[from] && !out[to]) out[to] = out[from];
        for (const [k, v] of Object.entries(mins)) if (v > 0 && !out['p-' + k]) out['p-' + k] = 1;
        return out;
      };
      const mi = cfg.mapInfo;
      const farmProfiles = Object.fromEntries(Object.entries(mi.farmProfiles ?? {}).map(([n, p]) => [n, { ...p, interest: fix(p.interest, p.mins) }]));
      cfg = { ...cfg, version: 6, mapInfo: { ...mi, interest: fix(mi.interest, mi.mins), farmProfiles } };
    }
    if ((cfg.version ?? 1) < 7) {
      // v7: interest has 3 stars (old 1 and 2 become 2 and 3).
      const up = (r: Record<string, number> = {}) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v > 0 ? Math.min(3, v + 1) : v]));
      const mi = cfg.mapInfo;
      const farmProfiles = Object.fromEntries(Object.entries(mi.farmProfiles ?? {}).map(([n, p]) => [n, { ...p, interest: up(p.interest) }]));
      cfg = { ...cfg, version: 7, mapInfo: { ...mi, interest: up(mi.interest), farmProfiles } };
    }
    if ((cfg.version ?? 1) < 8) {
      // v8: overlay 100% = old 80% (old scale ÷ 0.8).
      const old = cfg.hud?.scale ?? 1;
      const scale = Math.max(0.6, Math.min(1.6, Math.round((old / 0.8) * 20) / 20));
      cfg = { ...cfg, version: 8, hud: { ...cfg.hud, scale } };
    }
    if ((cfg.version ?? 1) < 9) {
      // v9: 100% = old 80% again; adjusted sizes keep their look (÷ 0.8).
      const old = cfg.hud?.scale ?? 1;
      const scale = old === 1 ? 1 : clampOverlayScale(Math.round((old / 0.8) * 20) / 20);
      cfg = { ...cfg, version: 9, hud: { ...cfg.hud, scale } };
    }
    if ((cfg.version ?? 1) < 10) {
      // v10: default text size 100% (was 110%).
      const appScale = cfg.ui.appScale === undefined || cfg.ui.appScale === 1.1 ? APP_SCALE_DEFAULT : cfg.ui.appScale;
      cfg = { ...cfg, version: 10, ui: { ...cfg.ui, appScale } };
    }
    if ((cfg.version ?? 1) < 11) {
      // v11: PoB2 hotkey; never Shift+letter alone, it would swallow that capital in the game chat.
      const used = new Set(
        Object.entries(cfg.hotkeys)
          .filter(([k]) => k !== 'pobCompare')
          .map(([, v]) => String(v || '').trim().toLowerCase())
          .filter(Boolean),
      );
      // Never Ctrl+Alt+C: the omnikey sends it to copy the item.
      const pobCompare = used.has('ctrl+shift+c') ? '' : 'Ctrl+Shift+C';
      cfg = { ...cfg, version: 11, hotkeys: { ...cfg.hotkeys, pobCompare } };
    }
    if ((cfg.version ?? 1) < 12) {
      // v12: overlay 100% = old 90%; adjusted sizes keep their look (÷ 0.9).
      const old = cfg.hud?.scale ?? 1;
      const scale = old === 1 ? 1 : clampOverlayScale(Math.round((old / 0.9) * 20) / 20);
      cfg = { ...cfg, version: 12, hud: { ...cfg.hud, scale } };
    }
    if ((cfg.version ?? 1) < 13) {
      // v13: stash prices on F7 (held Alt+S walked the character: PoE2 reads raw input); F8 if F7 is taken.
      // liveSearch only exists from v17 on (its F8 here is the default merge filled in); v17 moves it on a clash.
      const used = new Set(
        Object.entries(cfg.hotkeys)
          .filter(([k]) => k !== 'stashPrices' && k !== 'liveSearch')
          .map(([, v]) => String(v || '').trim().toLowerCase()),
      );
      const free = ['F7', 'F8'].find((k) => !used.has(k.toLowerCase())) ?? 'Alt+S';
      const stashPrices = cfg.hotkeys.stashPrices === 'Alt+S' ? free : cfg.hotkeys.stashPrices;
      cfg = { ...cfg, version: 13, hotkeys: { ...cfg.hotkeys, stashPrices } };
    }
    if ((cfg.version ?? 1) < 14) {
      // v14: stash prices fixed over the slots again; drop the old offsets and pin flag.
      const stash: Record<string, unknown> = { ...cfg.stash, offsetX: 0, offsetY: 0 };
      delete stash['pinned'];
      cfg = { ...cfg, version: 14, stash: stash as AppConfig['stash'] };
    }
    if ((cfg.version ?? 1) < 15) {
      // v15: layouts, gems and runes lost the 0.9 card zoom; adjusted sizes keep their look (× 0.9).
      const sizes: Record<string, number> = { ...(cfg.hud?.sizes ?? {}) };
      for (const k of ['layouts', 'gems', 'runes']) {
        const old = Number(sizes[k]);
        if (Number.isFinite(old) && old > 0 && old !== 1) sizes[k] = clampOverlaySize(Math.round(old * 0.9 * 20) / 20);
      }
      cfg = { ...cfg, version: 15, hud: { ...cfg.hud, sizes: sizes as AppConfig['hud']['sizes'] } };
    }
    let overlaysRescaled = false;
    if ((cfg.version ?? 1) < 16) {
      // v16: overlay 100% = old 110% (zoom.cjs BASE_SCALE). Also does v18's ×1.1 in one step, so the 0.05 rounding happens once.
      cfg = { ...rescaleOverlays(cfg, 1.21), version: 16 };
      overlaysRescaled = true;
    }
    if ((cfg.version ?? 1) < 17) {
      // v17: live search list off Alt+W (the W walked the character, as Alt+S did in v13); F8, F9 or F10 (runes default to F9).
      const used = new Set(
        Object.entries(cfg.hotkeys)
          .filter(([k]) => k !== 'liveSearch')
          .map(([, v]) => String(v || '').trim().toLowerCase())
          .filter(Boolean),
      );
      const free = ['F8', 'F9', 'F10'].find((k) => !used.has(k.toLowerCase())) ?? '';
      // The defaults already filled in F8 here, so a clash with another key (stash prices moved to F8 in v13) also moves it.
      const cur = String(cfg.hotkeys.liveSearch || '').trim();
      const liveSearch = !cur || cur === 'Alt+W' || used.has(cur.toLowerCase()) ? free : cur;
      cfg = { ...cfg, version: 17, hotkeys: { ...cfg.hotkeys, liveSearch } };
    }
    if ((cfg.version ?? 1) < 18) {
      // v18: overlay 100% = old 110% again.
      cfg = { ...(overlaysRescaled ? cfg : rescaleOverlays(cfg, 1.1)), version: 18 };
    }
    if ((cfg.version ?? 1) < 19) {
      // v19: Guide keys can be changed, HUD toggle on Alt+H; a key the player already gave another action keeps it.
      const usedBy = (name: string) =>
        new Set(
          Object.entries(cfg.hotkeys)
            .filter(([k]) => k !== name)
            .map(([, v]) => String(v || '').trim().toLowerCase())
            .filter(Boolean),
        );
      const keep = (name: 'toggleHud' | 'openGuide', want: string) => {
        const cur = String(cfg.hotkeys[name] || '').trim();
        if (cur && cur.toLowerCase() !== want.toLowerCase()) return cur;
        return usedBy(name).has(want.toLowerCase()) ? '' : want;
      };
      cfg = { ...cfg, hotkeys: { ...cfg.hotkeys, toggleHud: keep('toggleHud', 'Alt+H') } };
      cfg = { ...cfg, version: 19, hotkeys: { ...cfg.hotkeys, openGuide: keep('openGuide', 'Shift+Space') } };
    }
    if ((cfg.version ?? 1) < 20) {
      // v20: the Guide opens only by holding ESC; Shift+Space goes back to the game (the player can set it again in Help).
      const open = String(cfg.hotkeys.openGuide || '').trim().toLowerCase();
      cfg = { ...cfg, version: 20, hotkeys: { ...cfg.hotkeys, openGuide: open === 'shift+space' ? '' : cfg.hotkeys.openGuide } };
      // Configs from before the welcome existed belong to players who already know the app.
      cfg = { ...cfg, ui: { ...cfg.ui, welcomed: true } };
    }
    if ((cfg.version ?? 1) < 21) {
      // v21: putting the clipboard back after a price check starts off, as an explicit choice.
      cfg = { ...cfg, version: 21, price: { ...cfg.price, restoreClipboard: cfg.price.restoreClipboard === true } };
    }
    if ((cfg.version ?? 1) < 22) {
      // v22: "show optionals" became a guide style; off = Rush, on or missing = Complete.
      const { showOptionals, ...guide } = cfg.guide as AppConfig['guide'] & { showOptionals?: unknown };
      cfg = { ...cfg, version: 22, guide: { ...guide, style: showOptionals === false ? 'rush' : 'complete' } };
    }
    if ((cfg.version ?? 1) < 23) {
      // v23: the reward reading was hidden but saved as on; it stays on only for whoever had picked a key.
      const enabled = cfg.rewardsScan.enabled && !!cfg.hotkeys.rewardsScan;
      cfg = { ...cfg, version: 23, rewardsScan: { ...cfg.rewardsScan, enabled } };
    }
    if (!cfg.regex.seeded) {
      const lg = cfg.ui.lang;
      const seeds = SEED_IDS.map((id) => ({ id, name: seedName(id, lg, id), category: vendorCategory(lg), variants: seedTexts(id, 'en') }));
      cfg = { ...cfg, regex: { ...cfg.regex, saved: [...seeds, ...cfg.regex.saved], seeded: true } };
    }
    cfg = seedsFollowGame(cfg);
    // Searches saved with patterns that hit the wrong items are fixed before F6 or copy can paste them.
    const refreshed = refreshSavedSearches(cfg.regex.saved);
    if (refreshed) cfg = { ...cfg, regex: { ...cfg.regex, saved: refreshed } };
    if (JSON.stringify(stored ?? {}) !== JSON.stringify(cfg)) await bridge.config.set(cfg);
    this.config.set(cfg);
    this.loaded.set(true);
    bridge.config.onChanged((c) => this.config.set(withDefaults(c)));
  }

  private async waitConverted(): Promise<void> {
    let received = () => undefined as void;
    const converted = new Promise<void>((resolve) => (received = resolve));
    let newer = false;
    bridge.config.onChanged((c) => {
      newer = true;
      this.config.set(withDefaults(c));
      if (isConverted(c)) received();
    });
    const stored = await bridge.config.get();
    if (!newer) this.config.set(withDefaults(stored));
    if (!isConverted(stored)) await Promise.race([converted, new Promise((resolve) => setTimeout(resolve, CONVERT_WAIT_MS))]);
    this.loaded.set(true);
  }

  // Resolves once the main process has the new config (most callers do not wait).
  update(fn: (c: AppConfig) => AppConfig): Promise<boolean> {
    const prev = this.config();
    let next = fn(structuredClone(prev));
    if (next.ui?.lang && next.ui.lang !== prev.ui?.lang) next = translateDefaults(next, next.ui.lang);
    if (next.ui?.gameNames !== prev.ui?.gameNames) next = seedsFollowGame(next);
    this.config.set(next);
    return bridge.config.set(next, prev);
  }

  patch<K extends Exclude<keyof AppConfig, 'version'>>(section: K, values: Partial<AppConfig[K]>): Promise<boolean> {
    return this.update((c) => ({ ...c, [section]: { ...c[section], ...values } }));
  }
}
