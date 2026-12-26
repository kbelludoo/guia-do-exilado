import { CURRENT_WAYSTONE_MODS, MAP_PROP_MODS } from '../map-check/map-mods-pt';
import { Injectable, computed, inject, signal } from '@angular/core';
import { ConfigService } from './config.service';
import { GAME_TERMS } from './game-terms';
import { MIN_TEXT_NAME, itemIconPath } from './item-icons';
import { inBothLanguages, namePairs, sentenceAreas, swapGameTerms, textToPt } from './game-text';
import { bonusToPt } from './game-bonus-text';
import type { AreaInfo, FlatStep, GuideFile, QuestVerb } from './models';
import type { MapModDef } from '../../parser/map-parser';

export interface CampaignBonus {
  act: number;
  cat: 'resist' | 'spirit' | 'passive' | 'vitals' | 'choice' | 'other';
  title: string;
  where: string;
  area: string | null;
  how: string;
  // English names in order; the last one gives the bonus.
  items?: { item: string; verb: QuestVerb }[];
  value?: number;
  options?: string[];
  warn?: string;
  atEnd?: boolean;
  // Text before the game words are swapped (used by the search); filled at load time.
  written?: string;
}

// Guaranteed once per character when the league mechanic of the area is completed.
export interface LeagueReward {
  act: number;
  areas: string[];
  items?: string;
  generic?: { en: string; pt: string };
  // Game item whose image stands for a generic reward ("Amulet" -> Amber Amulet).
  art?: string;
}

@Injectable({ providedIn: 'root' })
export class DataService {
  readonly leagueRewards = signal<LeagueReward[]>([]);
  readonly areas = signal<AreaInfo[]>([]);
  private readonly guidePt = signal<GuideFile | null>(null);
  private readonly guideEn = signal<Record<string, { title?: string; notes?: string[] }>>({});
  // The base text is Portuguese; English comes from data/en/guide.json.
  readonly guide = computed<GuideFile | null>(() => {
    const g = this.guidePt();
    const en = this.guideEn();
    if (!g || this.cfg.config().ui?.lang !== 'en' || !Object.keys(en).length) return g;
    return { ...g, acts: g.acts.map((a) => ({ ...a, steps: a.steps.map((s) => (en[s.id] ? { ...s, title: en[s.id].title ?? s.title, notes: en[s.id].notes ?? s.notes } : s)) })) };
  });
  readonly mapMods = signal<MapModDef[]>([]);
  private readonly bonusesPt = signal<CampaignBonus[]>([]);
  private readonly bonusesEn = signal<Partial<CampaignBonus>[]>([]);
  readonly bonuses = computed<CampaignBonus[]>(() => {
    const pt = this.bonusesPt();
    const en = this.bonusesEn();
    const list = this.cfg.config().ui?.lang !== 'en' || en.length !== pt.length ? pt : pt.map((b, i) => ({ ...b, ...en[i] }));
    // Game names and terms follow the game language; `where` stays as written (it is localized when shown).
    return list.map((b) => ({
      ...b,
      written: [b.title, b.how, ...(b.options ?? []), b.warn].filter(Boolean).join(' '),
      title: this.bonusText(b.title),
      how: this.localize(b.how),
      options: b.options?.map((o) => this.bonusText(o)),
      warn: b.warn && this.localize(b.warn),
    }));
  });
  readonly namesPt = signal<{ classes: Record<string, string>; bases: Record<string, string>; uniques: Record<string, string>; areas: Record<string, string>; items: Record<string, string>; monsters: Record<string, string> }>({ classes: {}, bases: {}, uniques: {}, areas: {}, items: {}, monsters: {} });
  // Character classes and ascendancies; names-pt.json only has the item classes.
  private readonly heroesPt = signal<ReadonlyMap<string, string>>(new Map());
  private cfg = inject(ConfigService);
  readonly loaded = signal(false);
  private readonly itemArt = signal<ReadonlySet<string>>(new Set());

  itemIcon(en: string): string | undefined {
    return this.itemArt().has(en) ? itemIconPath(en) : undefined;
  }

  readonly itemFinder = computed(() => {
    const byName = new Map<string, string>();
    for (const en of this.itemArt()) {
      if (en.length < MIN_TEXT_NAME) continue;
      byName.set(this.gameName(en, 'items'), en);
      if (!byName.has(en)) byName.set(en, en);
    }
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const alts = [...byName.keys()].sort((a, b) => b.length - a.length).map(esc);
    return { byName, re: alts.length ? new RegExp('(?<![\\p{L}])(' + alts.join('|') + ')(?![\\p{L}])', 'u') : null };
  });

  readonly areaMap = computed(() => new Map(this.areas().map((a) => [a.id, a])));

  readonly allSteps = computed<FlatStep[]>(() => {
    const g = this.guide();
    if (!g) return [];
    return g.acts.flatMap((a) => a.steps.map((s) => ({ ...s, act: a.act, draft: !!a.draft })));
  });

  async load(): Promise<void> {
    if (this.loaded()) return;
    const json = (file: string) => fetch(`data/${file}`).then((r) => r.json());
    // Without one of these the app still opens: the names stay in English, or its list stays empty.
    const optional = (file: string) => json(file).catch(() => null);
    const use = <T>(value: T | null, apply: (v: T) => void) => {
      try {
        if (value) apply(value);
      } catch {
        /* a file with something else inside counts as missing */
      }
    };
    // All at once: every window waits for this before it draws.
    const [areas, guide, mapMods, names, classes, art, bonuses, league, guideEn, bonusesEn] = await Promise.all([
      json('areas.json'),
      json('guide.json'),
      json('map-mods.json'),
      optional('names-pt.json'),
      optional('classes.json'),
      optional('item-icons.json'),
      optional('campaign-bonuses.json'),
      optional('league-rewards.json'),
      optional('en/guide.json'),
      optional('en/campaign-bonuses.json'),
    ]);
    use(names, (n) => this.namesPt.set({ classes: n.classes ?? {}, bases: n.bases ?? {}, uniques: n.uniques ?? {}, areas: n.areas ?? {}, items: n.items ?? {}, monsters: n.monsters ?? {} }));
    use(classes, (c) => {
      const all = (c.classes as { en: string; pt: string; ascendancies: { en: string; pt: string }[] }[]).flatMap((x) => [x, ...x.ascendancies]);
      this.heroesPt.set(new Map(all.map((x) => [x.en, x.pt])));
    });
    this.mapMods.set([
      ...MAP_PROP_MODS.map((p) => ({ id: p.id, type: 'props' as const, patterns: [], prop: p.key, legacy: p.legacy })),
      ...(mapMods.mods as MapModDef[]).map((m) => ({ ...m, legacy: m.id !== '000' && !CURRENT_WAYSTONE_MODS.has(m.id) })),
    ]);
    use(art, (a) => this.itemArt.set(new Set(a.items ?? [])));
    use(bonuses, (b) => this.bonusesPt.set(b.bonuses ?? []));
    use(league, (l) => this.leagueRewards.set(l.rewards ?? []));
    // The two English files go together: without one, everything stays in Portuguese.
    use(guideEn && bonusesEn && ([guideEn, bonusesEn] as const), ([g, b]) => {
      this.guideEn.set(g);
      this.bonusesEn.set(b);
    });
    this.areas.set(areas.areas);
    this.guidePt.set(guide);
    this.loaded.set(true);
  }

  area(id: string | null | undefined): AreaInfo | undefined {
    return id ? this.areaMap().get(id.toLowerCase()) : undefined;
  }

  areaName(id: string | null | undefined): string {
    if (!id) return '';
    const en = this.area(id)?.name ?? id;
    return this.gameName(en, 'areas');
  }

  ptName(en: string, kind?: 'classes' | 'bases' | 'uniques' | 'areas' | 'items' | 'monsters'): string | undefined {
    const n = this.namesPt();
    if (!en) return undefined;
    const find = (name: string) => (kind ? (n[kind][name] ?? (kind === 'classes' ? this.heroesPt().get(name) : undefined)) : (n.uniques[name] ?? n.items[name] ?? n.monsters[name] ?? n.bases[name] ?? n.classes[name] ?? n.areas[name]));
    // A name newer than the app's catalogs keeps the key of its PoE2DB address, which has no apostrophe.
    return find(en) ?? (en.includes("'") ? find(en.replace(/'/g, '')) : undefined);
  }

  gameName(en: string, kind?: 'classes' | 'bases' | 'uniques' | 'areas' | 'items' | 'monsters'): string {
    if (this.namesMode() === 'en') return en;
    return this.ptName(en, kind) ?? en;
  }

  term(key: string, feminine = false): string {
    const t = GAME_TERMS[key];
    if (!t) return key;
    return this.namesMode() === 'pt' ? (feminine ? (t.ptF ?? t.pt) : t.pt) : t.en;
  }

  // A computed: whoever reads it is only worked out again when the language changes, not on every saved setting.
  readonly namesMode = computed<'en' | 'pt'>(() => (this.cfg.config().ui?.gameNames === 'pt' ? 'pt' : 'en'));

  private readonly ptPairs = computed(() => {
    const n = this.namesPt();
    // One-word bases ("Ring", "Blink") are plain words in a sentence, except the weapons ("Shortbow").
    const bases = Object.fromEntries(Object.entries(n.bases).filter(([en]) => en.includes(' ') || /(?:bow|sword|mace)$/.test(en)));
    return namePairs([sentenceAreas(n.areas), n.monsters, n.items, n.uniques, bases]);
  });

  searchable(text: string): string {
    return inBothLanguages(text, this.ptPairs());
  }

  localize(text: string): string {
    if (!text) return text;
    const mode = this.namesMode();
    const names = this.namesPt();
    const setup = mode + (this.cfg.config().ui?.lang ?? '');
    if (names !== this.localizeNames || setup !== this.localizeSetup) {
      this.localizeCache.clear();
      this.localizeNames = names;
      this.localizeSetup = setup;
    }
    const hit = this.localizeCache.get(text);
    if (hit !== undefined) return hit;
    const done = this.localizeRaw(text, mode);
    if (this.localizeCache.size > 2000) this.localizeCache.clear();
    this.localizeCache.set(text, done);
    return done;
  }

  private bonusText(text: string): string {
    return this.localize(this.namesMode() === 'pt' ? bonusToPt(text) : text);
  }

  private localizeCache = new Map<string, string>();
  private localizeNames: unknown = null;
  private localizeSetup = '';

  private localizeRaw(text: string, mode: 'en' | 'pt'): string {
    if (mode === 'en') return swapGameTerms(text, mode);
    return textToPt(text, this.ptPairs(), this.cfg.config().ui?.lang === 'en' ? 'en' : 'pt-BR');
  }

  // 8 = endgame. Acts not in the data yet come from the id (g5_, g6_); old interludes (p1_..p3_) are not campaign.
  actOf(areaId: string | null | undefined): number | null {
    if (!areaId) return null;
    const a = this.area(areaId);
    if (a) return a.act;
    const m = /^c?_?g(\d)_/.exec(areaId);
    return m ? Number(m[1]) : null;
  }

  isTown(areaId: string | null | undefined): boolean {
    return !!areaId && (/_town$/.test(areaId) || /^hideout/.test(areaId));
  }
}
