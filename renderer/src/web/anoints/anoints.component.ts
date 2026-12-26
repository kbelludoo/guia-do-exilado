import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import {
  EMOTION_ITEMS,
  type AnointData,
  type AnointList,
  type WordPicks,
  anointSearch,
  buildDictionary,
  keywordChips,
  keywordFilter,
  matchesKeywords,
  matchesText,
  newestList,
  passiveImage,
  shortEmotion,
  sortAnoints,
} from './anoint-logic';
import { AnointWordsComponent } from './anoint-words.component';

const PAGE = 40;
const TOAST_MS = 2600;

@Component({
  selector: 'app-anoints',
  imports: [FormsModule, TPipe, IconComponent, SelectComponent, AnointWordsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './anoints.component.html',
  styleUrl: './anoints.component.scss',
})
export class AnointsComponent {
  private cfg = inject(ConfigService);
  private pob = inject(PobService);
  private i18n = inject(I18n);
  private data = inject(DataService);
  private icons = inject(IconsService);

  protected readonly loading = signal(true);
  protected readonly error = signal('');
  private readonly recipes = signal<readonly AnointData[]>([]);

  protected readonly sortDesc = computed(() => this.cfg.config().anoints?.sortDesc === true);
  protected readonly namesPt = computed(() => this.data.namesMode() === 'pt');
  protected readonly sortOptions = computed<SelectOption[]>(() => [
    { value: 'asc', label: this.i18n.t('anoints.sortAsc') },
    { value: 'desc', label: this.i18n.t('anoints.sortDesc') },
  ]);

  protected readonly search = signal('');
  protected readonly picks = signal<WordPicks>({ want: [], avoid: [] });
  protected readonly needAll = signal(true);
  protected readonly hidden = signal<ReadonlySet<number>>(new Set());
  protected readonly shown = signal(PAGE);
  protected readonly toast = signal('');
  private readonly brokenPictures = signal<ReadonlySet<string>>(new Set());
  private readonly rows = viewChild<ElementRef<HTMLElement>>('rows');
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly dictionary = computed(() => buildDictionary(this.recipes()));
  private readonly sorted = computed(() => sortAnoints(this.recipes(), this.sortDesc()));
  private readonly filter = computed(() => keywordFilter(this.picks().want, this.picks().avoid, this.needAll()));

  protected readonly results = computed(() => {
    const f = this.filter();
    const q = this.search();
    const hide = this.hidden();
    return this.sorted().filter((a) => !hide.has(a.id) && matchesKeywords(a.stats, f) && matchesText(a.name, a.stats, q));
  });
  protected readonly visible = computed(() => this.results().slice(0, this.shown()));

  // Text search and "any" do not change the words.
  protected readonly chips = computed(() => {
    const f = this.filter();
    const base = { ...f, any: [] };
    const hide = this.hidden();
    const stats = this.sorted()
      .filter((a) => !hide.has(a.id) && matchesKeywords(a.stats, base))
      .map((a) => a.stats);
    return keywordChips(stats, this.dictionary(), f);
  });

  constructor() {
    void this.icons.load();
    void this.data.load();
    void this.loadRecipes();
    inject(DestroyRef).onDestroy(() => {
      if (this.toastTimer) clearTimeout(this.toastTimer);
    });
  }

  private async loadRecipes(): Promise<void> {
    try {
      const own: AnointList = await fetch('data/instills.json').then((r) => r.json());
      this.recipes.set(own.recipes);
      this.loading.set(false);
      const pob = await this.pob.anointRecipes().catch(() => null);
      this.recipes.set(newestList(own, pob?.ok ? pob.data : null).recipes);
    } catch {
      this.error.set(this.i18n.t('anoints.loadFailed'));
    } finally {
      this.loading.set(false);
    }
  }

  protected emotionName(e: string): string {
    return this.data.gameName(EMOTION_ITEMS[e] ?? e, 'items');
  }

  protected emotionIcon(e: string): string {
    return this.icons.get(EMOTION_ITEMS[e] ?? e);
  }

  protected emotionShort(e: string): string {
    return shortEmotion(this.emotionName(e));
  }

  protected picture(a: AnointData): string {
    const src = passiveImage(a.icon);
    return this.brokenPictures().has(src) ? '' : src;
  }

  protected noPicture(src: string): void {
    this.brokenPictures.set(new Set([...this.brokenPictures(), src]));
  }

  protected setSort(desc: boolean): void {
    this.cfg.patch('anoints', { sortDesc: desc });
    this.restart();
  }

  protected setPicks(picks: WordPicks): void {
    this.picks.set(picks);
    this.restart();
  }

  protected setNeedAll(on: boolean): void {
    this.needAll.set(on);
    this.restart();
  }

  protected setSearch(q: string): void {
    this.search.set(q);
    this.restart();
  }

  // A new list starts from its top.
  private restart(): void {
    this.shown.set(PAGE);
    this.rows()?.nativeElement.scrollTo({ top: 0 });
  }

  protected hide(id: number, ev: Event): void {
    // The row goes away with the focus, so the keyboard moves on to its neighbour.
    const row = (ev.currentTarget as HTMLElement).closest('li');
    const near = row?.nextElementSibling?.querySelector<HTMLElement>('.icon-btn') ?? row?.previousElementSibling?.querySelector<HTMLElement>('.icon-btn');
    near?.focus({ preventScroll: true });
    this.hidden.set(new Set([...this.hidden(), id]));
  }

  protected unhideAll(): void {
    this.hidden.set(new Set());
  }

  protected more(): void {
    this.shown.set(this.shown() + PAGE);
  }

  protected async searchInGame(a: AnointData): Promise<void> {
    const text = anointSearch(a.name);
    if (!text) return;
    const res = await bridge.anoints.searchInGame(text);
    if (res.ok) return this.say(this.i18n.t('anoints.pasted', { name: a.name }));
    if (res.reason === 'busy') return;
    if (res.reason === 'no-game') return this.say(this.i18n.t('anoints.noGame'));
    this.say(this.i18n.t(res.reason === 'app-only' ? 'pob2.appOnly' : 'anoints.searchFailed'));
  }

  private say(text: string): void {
    this.toast.set(text);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(''), TOAST_MS);
  }
}
