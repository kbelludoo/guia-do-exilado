import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { BuildsService, type BuildCreator } from '../builds/builds.service';
import { I18n } from '../i18n/i18n';
import { type Guide, type GuideCategory, type GuideLevel } from './guide-types';
import { guidesFor } from './guides-index';

export const KEY = 'gde.guides.v1';

export const KEY2 = 'gde.guides.v2';

export interface Seg {
  t: string;
  b: boolean;
}

export interface Saved {
  fav: string[];
  later: string[];
  recent: string[];
  done: string[];
}

export type View = 'all' | 'fav' | 'later' | 'recent';

@Injectable()
export class GuidesState {
  private game = inject(DataService);
  private i18n = inject(I18n);
  private builds = inject(BuildsService);

  readonly all = computed(() => guidesFor(this.i18n.lang()));

  readonly openId = signal<string | null>(null);

  readonly chapter = signal(0);

  readonly query = signal('');

  readonly cat = signal<GuideCategory | 'all'>('all');
  readonly level = signal<GuideLevel | null>(null);
  readonly creatorId = signal('');
  readonly view = signal<View>('all');
  // Last part opened of each guide.
  readonly progress = signal<Record<string, number>>(this.loadProgress());
  readonly saved = signal<Saved>(this.loadSaved());
  readonly copiedPattern = signal('');
  readonly guide = computed<Guide | null>(() => this.all().find((g) => g.id === this.openId()) ?? null);

  readonly isAbout = computed(() => this.chapter() < 0);

  readonly hasFilter = computed(() => !!this.query().trim() || this.cat() !== 'all' || !!this.level() || !!this.creatorId() || this.view() !== 'all');

  private loadProgress(): Record<string, number> {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
      return Object.fromEntries(Object.entries(v).filter(([, n]) => Number.isInteger(n)));
    } catch {
      return {};
    }
  }

  private loadSaved(): Saved {
    try {
      const v = JSON.parse(localStorage.getItem(KEY2) ?? '{}') as Partial<Saved>;
      const arr = (x: unknown): string[] => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : []);
      return { fav: arr(v.fav), later: arr(v.later), recent: arr(v.recent), done: arr(v.done) };
    } catch {
      return { fav: [], later: [], recent: [], done: [] };
    }
  }

  isDone(id: string): boolean {
    return this.saved().done.includes(id);
  }

  // Part a guide was left at, or -1 when it was not started or is done.
  stoppedAt(g: Guide): number {
    const at = this.progress()[g.id] ?? 0;
    return at > 0 && !this.isDone(g.id) ? Math.min(at, g.chapters.length - 1) : -1;
  }

  open(g: Guide): void {
    this.openId.set(g.id);
    this.chapter.set(this.stoppedAt(g));
    this.saved.update((s) => ({ ...s, recent: [g.id, ...s.recent.filter((i) => i !== g.id)].slice(0, 20) }));
  }

  go(i: number): void {
    this.chapter.set(i);
    document.querySelector('.guides-body')?.closest('.content')?.scrollTo({ top: 0 });
    const g = this.guide();
    if (g && i === g.chapters.length - 1) {
      this.saved.update((s) => (s.done.includes(g.id) ? s : { ...s, done: [...s.done, g.id] }));
    }
  }

  isFav(id: string): boolean {
    return this.saved().fav.includes(id);
  }

  isLater(id: string): boolean {
    return this.saved().later.includes(id);
  }

  toggle(list: 'fav' | 'later', id: string): void {
    this.saved.update((s) => ({ ...s, [list]: s[list].includes(id) ? s[list].filter((i) => i !== id) : [...s[list], id] }));
  }

  creator(id: string): BuildCreator | undefined {
    return this.builds.creator(id);
  }

  link(url: string): void {
    if (url) void bridge.files.openExternal(url);
  }

  // Without innerHTML.
  segs(text: string): Seg[] {
    return this.game.localize(text).split('**').map((t, i) => ({ t, b: i % 2 === 1 }));
  }

  rarityLabel(r: string): string {
    return this.game.term('rarity.' + r);
  }

  gn(name: string): string {
    return this.game.gameName(name);
  }

  loc(text: string): string {
    return this.game.localize(text);
  }
}
