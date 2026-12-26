import { Injectable, computed, inject, signal } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { COPY_NOTE_MS } from '../background/trade-regex-copy';
import { I18n } from '../i18n/i18n';
import { libGroup } from '../stash-search/regex-library-cards';
import { RegexState } from '../stash-search/regex.state';
import type { MapModType } from './map-mods-pt';
import { MapInfoService } from './map-info.service';
import { type MapMark, inSearch } from './map-verdict';

export type MarkKind = Exclude<MapMark, ''>;

export interface TextPart {
  t: string;
  num: boolean;
}

export interface MapRow {
  id: string;
  type: MapModType;
  // Property key, only on the waystone properties.
  prop: string;
  label: string;
  parts: TextPart[];
  // The game text, only when it adds something to the name.
  example: string;
  mark: MapMark;
  min: number;
  // Rated only on the Waystone card, never in the search.
  cardOnly: boolean;
  legacy: boolean;
}

export const DEFAULT_AVOID_PROFILE = 'Padrão';
export const DEFAULT_WANT_PROFILE = 'Currency';

const MAX_NAME = 80;

@Injectable()
export class MapsState {
  private readonly data = inject(DataService);
  private readonly maps = inject(MapInfoService);
  private readonly cfg = inject(ConfigService);
  private readonly i18n = inject(I18n);
  private readonly regex = inject(RegexState);

  readonly editing = signal(false);
  readonly moreOpen = signal(false);
  // The regex text on the entry screen, hidden until the magnifier is used.
  readonly regexOpen = signal(false);

  readonly rows = computed<MapRow[]>(() => {
    const mins = this.cfg.config().mapInfo.mins ?? {};
    return this.data.mapMods().map((m) => {
      const label = this.maps.label(m.id);
      return {
        id: m.id,
        type: m.type as MapModType,
        prop: m.prop ?? '',
        label,
        parts: labelParts(label),
        example: exampleOf(m.patterns[0]?.join(' / ') ?? '', label),
        mark: this.maps.markOf(m.id),
        min: m.prop ? (mins[m.prop] ?? 0) : 0,
        cardOnly: !inSearch(m),
        legacy: !!m.legacy,
      };
    });
  });

  private readonly searchRows = computed(() => this.rows().filter((r) => !r.cardOnly));
  readonly avoided = computed(() => this.searchRows().filter((r) => r.mark === 'avoid'));
  readonly wanted = computed(() => this.searchRows().filter((r) => r.mark === 'want'));
  readonly markedCount = computed(() => this.avoided().length + this.wanted().length);

  marked(kind: MarkKind): MapRow[] {
    return kind === 'avoid' ? this.avoided() : this.wanted();
  }

  readonly search = computed(() => this.maps.searchBy(this.maps.searchPrefs()));

  activeProfile(kind: MarkKind): string {
    const mi = this.cfg.config().mapInfo;
    return kind === 'avoid' ? mi.profile || DEFAULT_AVOID_PROFILE : mi.farmProfile || DEFAULT_WANT_PROFILE;
  }

  profileNames(kind: MarkKind): string[] {
    return kind === 'avoid' ? this.maps.profileNames() : this.maps.farmNames();
  }

  chooseProfile(kind: MarkKind, name: string): void {
    if (kind === 'avoid') this.maps.switchProfile(name);
    else this.maps.switchFarm(name);
  }

  // The default avoid profile is stored in Portuguese; on screen it shows in the interface language.
  profileLabel(name: string): string {
    return name === DEFAULT_AVOID_PROFILE ? this.i18n.t('map.profile.default') : name;
  }

  readonly saveName = signal('');

  readonly suggestedName = computed(() => {
    const parts = [
      this.avoided().length ? this.profileLabel(this.activeProfile('avoid')) : '',
      this.wanted().length ? this.activeProfile('want') : '',
    ];
    return parts.filter(Boolean).join(' · ').slice(0, MAX_NAME);
  });

  // The same text is never saved twice: saving it again renames it or gives it the star.
  saveSearch(fav: boolean): boolean {
    const text = this.search().text;
    if (!text) return false;
    const typed = this.saveName().trim().slice(0, MAX_NAME);
    this.cfg.update((c) => {
      const old = c.regex.saved.find((s) => libGroup(s) === 'map' && s.variants[0] === text);
      const saved = old
        ? c.regex.saved.map((s) => (s === old ? { ...s, kind: 'map' as const, name: typed || s.name, fav: fav || !!s.fav } : s))
        : [{ id: crypto.randomUUID(), kind: 'map' as const, name: typed || this.suggestedName(), category: this.i18n.t('regex.cat.maps'), variants: [text], fav }, ...c.regex.saved];
      return { ...c, regex: { ...c.regex, saved } };
    });
    this.saveName.set('');
    return true;
  }

  readonly tradeNote = signal('');
  private noteTimer: ReturnType<typeof setTimeout> | undefined;

  note(text: string): void {
    this.tradeNote.set(text);
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.tradeNote.set(''), COPY_NOTE_MS);
  }

  flash(msg: string): void {
    this.regex.flash(msg);
  }
}

// The mod list writes every number as "#": these are plain counts, the others are percentages.
const PLAIN_NUMBER = /#(?!%| (?:seconds|out|additional|extra|Grasping)\b)/g;

function labelParts(label: string): TextPart[] {
  return label
    .replace(PLAIN_NUMBER, '#%')
    .split(/([+-]?#%?)/)
    .filter(Boolean)
    .map((t) => ({ t, num: /#/.test(t) }));
}

function exampleOf(example: string, label: string): string {
  const norm = (t: string) =>
    t
      .toLowerCase()
      .replace(/[-+#%\d.]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return norm(example) === norm(label) ? '' : example;
}
