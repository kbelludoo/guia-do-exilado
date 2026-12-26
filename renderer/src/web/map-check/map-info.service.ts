import { Injectable, computed, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { I18n } from '../i18n/i18n';
import type { ParsedItem } from '../../parser/item-parser';
import type { MapInfo } from '../../parser/map-parser';
import { MAP_MOD_DEFAULT_RANKS, MAP_MOD_LABELS } from './map-mods-pt';
import { MAP_PROPS, MapSearch, buildMapTokens } from './map-regex';
import { AVOID_RANK, DEFAULT_SEARCH_PREFS, MapMark, MapProfile, MapSearchPrefs, WANT_STARS, inSearch, markOf, rateMap, searchFor } from './map-verdict';

const RANK_COUNT = 5;

const DEFAULT_RISK_PROFILE = 'Padrão';

@Injectable({ providedIn: 'root' })
export class MapInfoService {
  private cfg = inject(ConfigService);
  private data = inject(DataService);
  private i18n = inject(I18n);

  // In Portuguese there is no official text for every mod yet, so it uses the short pt-BR label.
  label(id: string): string {
    if (this.data.namesMode() === 'en') {
      const def = this.data.mapMods().find((m) => m.id === id);
      if (def?.prop) return MAP_PROPS.find((p) => p.key === def.prop)?.label ?? id;
      return def?.patterns[0]?.join(' / ') ?? (id === '000' ? 'Unknown modifiers' : id);
    }
    return MAP_MOD_LABELS[id] ?? id;
  }

  rank(id: string): number {
    // A danger rating on a property (left by old versions) has no meaning.
    if (id.startsWith('p-')) return 0;
    const custom = this.cfg.config().mapInfo.ranks[id];
    return custom ?? MAP_MOD_DEFAULT_RANKS[id] ?? 0;
  }

  isHidden(id: string): boolean {
    return !!this.cfg.config().mapInfo.hidden[id];
  }

  markOf(id: string): MapMark {
    return markOf(this, id);
  }

  setMark(id: string, mark: MapMark): void {
    const prop = id.startsWith('p-') ? id.slice(2) : '';
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      const ranks = prop ? mi.ranks : { ...mi.ranks, [id]: mark === 'avoid' ? AVOID_RANK : this.unmarkedRank(id) };
      const interest = { ...mi.interest, [id]: mark === 'want' ? WANT_STARS : 0 };
      const mins = prop && mark !== 'want' ? { ...mi.mins, [prop]: 0 } : mi.mins;
      return { ...c, mapInfo: { ...mi, ranks, interest, mins } };
    });
  }

  // "Easy" on the Waystone card is not a mark, so it stays.
  private unmarkedRank(id: string): number {
    return this.rank(id) === 1 ? 1 : 0;
  }

  // Only what the search uses: ratings of unknown and old mods belong to the Waystone card.
  clearMarks(): void {
    const ids = this.data.mapMods().filter(inSearch).map((m) => m.id);
    const none = Object.fromEntries(ids.map((id) => [id, 0]));
    const ranks = Object.fromEntries(ids.filter((id) => !id.startsWith('p-')).map((id) => [id, this.unmarkedRank(id)]));
    this.cfg.update((c) => ({ ...c, mapInfo: { ...c.mapInfo, ranks: { ...c.mapInfo.ranks, ...ranks }, interest: { ...c.mapInfo.interest, ...none }, mins: {} } }));
  }

  setHidden(id: string, hidden: boolean): void {
    this.cfg.update((c) => ({ ...c, mapInfo: { ...c.mapInfo, hidden: { ...c.mapInfo.hidden, [id]: hidden } } }));
  }

  resetAll(): void {
    this.cfg.update((c) => ({ ...c, mapInfo: { ...c.mapInfo, ranks: {}, hidden: {} } }));
  }

  readonly activeProfileLabel = computed(() => {
    const name = this.cfg.config().mapInfo.profile || DEFAULT_RISK_PROFILE;
    return name === DEFAULT_RISK_PROFILE ? this.i18n.t('map.profile.default') : name;
  });

  readonly profileNames = computed(() => {
    const mi = this.cfg.config().mapInfo;
    const cur = mi.profile || 'Padrão';
    return [cur, ...Object.keys(mi.profiles ?? {}).filter((n) => n !== cur)].sort((a, b) => a.localeCompare(b));
  });

  switchProfile(name: string): void {
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      if (name === mi.profile) return c;
      const profiles = { ...(mi.profiles ?? {}), [mi.profile || 'Padrão']: { ranks: mi.ranks, hidden: mi.hidden } };
      const next = profiles[name] ?? { ranks: {}, hidden: {} };
      delete profiles[name];
      return { ...c, mapInfo: { ...mi, profile: name, profiles, ranks: next.ranks, hidden: next.hidden } };
    });
  }

  createProfile(name: string): void {
    name = name.trim();
    if (!name || this.profileNames().includes(name)) return;
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      const profiles = { ...(mi.profiles ?? {}), [mi.profile || 'Padrão']: { ranks: mi.ranks, hidden: mi.hidden } };
      return { ...c, mapInfo: { ...mi, profile: name, profiles } };
    });
  }

  // At least one always remains.
  deleteProfile(): void {
    const others = this.profileNames().filter((n) => n !== this.cfg.config().mapInfo.profile);
    if (!others.length) return;
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      const profiles = { ...(mi.profiles ?? {}) };
      const next = profiles[others[0]];
      delete profiles[others[0]];
      return { ...c, mapInfo: { ...mi, profile: others[0], profiles, ranks: next.ranks, hidden: next.hidden } };
    });
  }

  renameProfile(from: string, to: string): void {
    to = to.trim().slice(0, 40);
    if (!to || to === from || this.profileNames().includes(to)) return;
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      if ((mi.profile || 'Padrão') === from) return { ...c, mapInfo: { ...mi, profile: to } };
      const profiles = { ...(mi.profiles ?? {}) };
      if (!profiles[from]) return c;
      profiles[to] = profiles[from];
      delete profiles[from];
      return { ...c, mapInfo: { ...mi, profiles } };
    });
  }

  deleteProfileNamed(name: string): void {
    if (this.profileNames().length < 2) return;
    if ((this.cfg.config().mapInfo.profile || 'Padrão') === name) return this.deleteProfile();
    this.cfg.update((c) => {
      const profiles = { ...(c.mapInfo.profiles ?? {}) };
      delete profiles[name];
      return { ...c, mapInfo: { ...c.mapInfo, profiles } };
    });
  }

  renameFarm(from: string, to: string): void {
    to = to.trim().slice(0, 40);
    if (!to || to === from || this.farmNames().includes(to)) return;
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      if ((mi.farmProfile || 'Currency') === from) return { ...c, mapInfo: { ...mi, farmProfile: to } };
      const farmProfiles = { ...(mi.farmProfiles ?? {}) };
      if (!farmProfiles[from]) return c;
      farmProfiles[to] = farmProfiles[from];
      delete farmProfiles[from];
      return { ...c, mapInfo: { ...mi, farmProfiles } };
    });
  }

  deleteFarmNamed(name: string): void {
    if (this.farmNames().length < 2) return;
    if ((this.cfg.config().mapInfo.farmProfile || 'Currency') === name) return this.deleteFarm();
    this.cfg.update((c) => {
      const farmProfiles = { ...(c.mapInfo.farmProfiles ?? {}) };
      delete farmProfiles[name];
      return { ...c, mapInfo: { ...c.mapInfo, farmProfiles } };
    });
  }

  exportProfile(): string {
    const mi = this.cfg.config().mapInfo;
    return JSON.stringify({ app: 'guia-do-exilado', kind: 'map-profile', name: mi.profile, ranks: mi.ranks, hidden: mi.hidden });
  }

  importProfile(text: string): string {
    try {
      const o = JSON.parse(text.trim());
      if (o?.kind !== 'map-profile' || typeof o.ranks !== 'object') return '';
      const clean = (r: Record<string, unknown>, ok: (v: unknown) => boolean) =>
        Object.fromEntries(Object.entries(r ?? {}).filter(([k, v]) => /^\d{3}$/.test(k) && ok(v)));
      const ranks = clean(o.ranks, (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < RANK_COUNT) as Record<string, number>;
      const hidden = clean(o.hidden, (v) => typeof v === 'boolean') as Record<string, boolean>;
      let name = String(o.name || this.i18n.t('map.importedName')).slice(0, 40);
      while (this.profileNames().includes(name)) name += ' (2)';
      this.cfg.update((c) => {
        const mi = c.mapInfo;
        const profiles = { ...(mi.profiles ?? {}), [mi.profile || 'Padrão']: { ranks: mi.ranks, hidden: mi.hidden } };
        return { ...c, mapInfo: { ...mi, profile: name, profiles, ranks, hidden } };
      });
      return name;
    } catch {
      return '';
    }
  }

  // Client language: the search compares with the text the game shows.
  private readonly tokens = computed(() => buildMapTokens(this.data.mapMods(), this.data.namesMode()));

  profileNow(): MapProfile {
    return {
      rank: (id) => this.rank(id),
      hidden: (id) => this.isHidden(id),
      interest: (id) => this.interest(id),
      label: (id) => this.label(id),
      mins: this.cfg.config().mapInfo.mins ?? {},
    };
  }

  searchBy(o: MapSearchPrefs): MapSearch {
    return searchFor(this.data.mapMods(), this.profileNow(), o, this.tokens(), this.data.namesMode());
  }

  // Kept in the config because the Waystone card is another window and must judge the same way.
  readonly searchPrefs = computed<MapSearchPrefs>(() => {
    const s = this.cfg.config().mapInfo.search;
    return { all: s?.all ?? DEFAULT_SEARCH_PREFS.all, round: s?.round ?? DEFAULT_SEARCH_PREFS.round };
  });

  setSearchPrefs(p: Partial<MapSearchPrefs>): void {
    const search = { ...this.searchPrefs(), ...p };
    this.cfg.update((c) => ({ ...c, mapInfo: { ...c.mapInfo, search } }));
  }

  interest(id: string): number {
    return this.cfg.config().mapInfo.interest?.[id] ?? 0;
  }

  setMin(key: string, v: number): void {
    const n = Math.max(0, Math.min(199, Math.floor(v) || 0));
    this.cfg.update((c) => ({ ...c, mapInfo: { ...c.mapInfo, mins: { ...c.mapInfo.mins, [key]: n } } }));
  }

  readonly farmNames = computed(() => {
    const mi = this.cfg.config().mapInfo;
    const cur = mi.farmProfile || 'Currency';
    return [cur, ...Object.keys(mi.farmProfiles ?? {}).filter((n) => n !== cur)].sort((a, b) => a.localeCompare(b));
  });

  switchFarm(name: string): void {
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      if (name === mi.farmProfile) return c;
      const farmProfiles = { ...(mi.farmProfiles ?? {}), [mi.farmProfile || 'Currency']: { interest: mi.interest, mins: mi.mins } };
      const next = farmProfiles[name] ?? { interest: {}, mins: {} };
      delete farmProfiles[name];
      return { ...c, mapInfo: { ...mi, farmProfile: name, farmProfiles, interest: next.interest, mins: next.mins } };
    });
  }

  createFarm(name: string, preset?: string): void {
    name = name.trim();
    if (!name || this.farmNames().includes(name)) return;
    const p = FARM_PRESETS.find((x) => x.id === preset);
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      const farmProfiles = { ...(mi.farmProfiles ?? {}), [mi.farmProfile || 'Currency']: { interest: mi.interest, mins: mi.mins } };
      const interest = p ? { ...p.interest } : { ...mi.interest };
      const mins = p ? { ...p.mins } : { ...mi.mins };
      return { ...c, mapInfo: { ...mi, farmProfile: name, farmProfiles, interest, mins } };
    });
  }

  deleteFarm(): void {
    const others = this.farmNames().filter((n) => n !== this.cfg.config().mapInfo.farmProfile);
    if (!others.length) return;
    this.cfg.update((c) => {
      const mi = c.mapInfo;
      const farmProfiles = { ...(mi.farmProfiles ?? {}) };
      const next = farmProfiles[others[0]];
      delete farmProfiles[others[0]];
      return { ...c, mapInfo: { ...mi, farmProfile: others[0], farmProfiles, interest: next.interest, mins: next.mins } };
    });
  }

  exportFarm(): string {
    const mi = this.cfg.config().mapInfo;
    return JSON.stringify({ app: 'guia-do-exilado', kind: 'farm-profile', v: 2, name: mi.farmProfile, interest: mi.interest, mins: mi.mins });
  }

  importFarm(text: string): string {
    try {
      const o = JSON.parse(text.trim());
      if (o?.kind !== 'farm-profile' || typeof o.interest !== 'object') return '';
      // Profiles exported before the 3-star scale (without "v") had 1 = desirable and 2 = priority.
      const legacy = o.v !== 2;
      const interest = Object.fromEntries(
        Object.entries(o.interest ?? {})
          .filter(([k, v]) => /^(\d{3}|p-[A-Za-z]+)$/.test(k) && [0, 1, 2, 3].includes(v as number))
          .map(([k, v]) => [k, legacy && (v as number) > 0 ? Math.min(3, (v as number) + 1) : v]),
      ) as Record<string, number>;
      const mins = Object.fromEntries(
        Object.entries(o.mins ?? {}).filter(([k, v]) => MAP_PROPS.some((p) => p.key === k) && Number.isInteger(v) && (v as number) >= 0 && (v as number) < 200),
      ) as Record<string, number>;
      let name = String(o.name || this.i18n.t('map.importedName')).slice(0, 40);
      while (this.farmNames().includes(name)) name += ' (2)';
      this.cfg.update((c) => {
        const mi = c.mapInfo;
        const farmProfiles = { ...(mi.farmProfiles ?? {}), [mi.farmProfile || 'Currency']: { interest: mi.interest, mins: mi.mins } };
        return { ...c, mapInfo: { ...mi, farmProfile: name, farmProfiles, interest, mins } };
      });
      return name;
    } catch {
      return '';
    }
  }

  isMap(item: ParsedItem | null): boolean {
    return !!item && (/waystone/i.test(item.itemClass) || /waystone/i.test(item.base));
  }

  parse(item: ParsedItem, round = false): MapInfo {
    return rateMap(item, this.data.mapMods(), this.profileNow(), round);
  }
}

// Interest: 3 stars = priority, 2 = desirable, 1 = interesting. Mod ids: renderer/public/data/map-mods.json.
export const FARM_PRESETS: { id: string; interest: Record<string, number>; mins: Record<string, number> }[] = [
  { id: 'currency', interest: { 'p-rarity': 3, 'p-monsterRarity': 2, 'p-pack': 2 }, mins: {} },
  { id: 'sustain', interest: { 'p-waystones': 3, 'p-pack': 2 }, mins: {} },
  { id: 'rares', interest: { 'p-monsterRarity': 3, 'p-pack': 2 }, mins: {} },
  { id: 'custom', interest: {}, mins: {} },
];
