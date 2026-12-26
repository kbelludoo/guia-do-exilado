import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, inject, linkedSignal, signal } from '@angular/core';
import { bridge, type GemsShowPayload, type Pob2GemInfo, type PobBuildData } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { keyLabel } from '../ui/key-label';
import { OverlayHeroComponent } from '../ui/overlay-hero.component';
import { GemChainComponent } from './gem-chain.component';
import { DEMO_BUILD, DEMO_GEMS } from './gems-demo';
import {
  buildSearches,
  copiedToEnglish,
  cutGroups,
  findGem,
  gameGemName,
  gemTypeOf,
  gemsOfType,
  groupGemNames,
  initialSet,
  matchRank,
  reverseNames,
  stepSet,
  stripTier,
  type GemType,
  type GroupLike,
} from './gem-logic';

interface GemRow {
  key: string;
  name: string;
  color: Pob2GemInfo['color'];
  support: boolean;
  enabled: boolean;
  level: number | null;
  hit: boolean;
  search: string;
  icon: string;
}

interface GroupView {
  key: string;
  title: string;
  hit: boolean;
  gems: GemRow[];
  // First skill of the group leads it; the rest are listed under it.
  head: GemRow | null;
  rest: GemRow[];
  searches: string[];
  split: boolean;
  tooLong: boolean;
}

const PASTED_MS = 1600;
const GLOW: Record<Pob2GemInfo['color'], string> = { red: '240, 110, 90', green: '110, 220, 90', blue: '110, 155, 255', white: '201, 120, 55' };
const UNCUT_NAMES: Record<GemType, string> = { skill: 'Uncut Skill Gem', support: 'Uncut Support Gem', spirit: 'Uncut Spirit Gem' };

function withHead(view: GroupView): GroupView {
  const at = view.gems.findIndex((r) => !r.support);
  if (at < 0) return { ...view, head: null, rest: view.gems };
  return { ...view, head: view.gems[at], rest: view.gems.filter((_, i) => i !== at) };
}

@Component({
  selector: 'app-gems-overlay',
  imports: [TPipe, IconComponent, OverlayHeroComponent, GemChainComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gems-overlay.component.html',
  styleUrl: './gems-overlay.component.scss',
})
export class GemsOverlayComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private injector = inject(Injector);
  private data = inject(DataService);
  private pob = inject(PobService);
  private cfg = inject(ConfigService);
  private itemIcons = inject(IconsService);
  private i18n = inject(I18n);

  // Changes right away on click, then follows the saved value.
  protected readonly pinned = linkedSignal(() => this.cfg.config().gems?.pinned === true);
  protected readonly setKeys = computed(() => {
    const hk = this.cfg.config().hotkeys;
    return { prev: keyLabel(hk.gemSetPrev), next: keyLabel(hk.gemSetNext) };
  });

  private readonly demo = /[?&]demo=1\b/.test(location.hash);
  protected readonly payload = signal<GemsShowPayload | null>(null);
  protected readonly state = signal<'loading' | 'error' | 'ready'>('loading');
  protected readonly errorText = signal('');
  private readonly build = signal<PobBuildData | null>(null);
  private readonly info = signal<Record<string, Pob2GemInfo> | null>(null);
  private readonly ptByEn = signal<Record<string, string>>({});
  private readonly icons = signal<Record<string, string>>({});
  protected readonly setIndex = signal(0);
  protected readonly showAll = signal(false);
  protected readonly pasted = signal(false);
  private pastedTimer: ReturnType<typeof setTimeout> | null = null;
  private loadSeq = 0;

  private readonly reverse = computed(() => reverseNames(this.ptByEn()));
  protected readonly sets = computed(() => (this.build()?.skillSets ?? []).filter((s) => s.groups.length));
  protected readonly set = computed(() => this.sets()[this.setIndex()]);
  protected readonly mode = computed(() => this.payload()?.mode ?? 'gem');
  private readonly uncutType = computed<GemType>(() => this.payload()?.uncut?.type ?? 'skill');

  private readonly infoOf = (name: string): Pob2GemInfo | null => this.info()?.[name] ?? null;
  private readonly nameMode = computed(() => this.data.namesMode());

  private readonly candidates = computed(() => {
    const g = this.payload()?.gem;
    return g ? copiedToEnglish(g.name, g.lang, this.reverse()) : [];
  });
  private readonly found = computed(() => findGem(this.sets(), this.candidates()));
  protected readonly inBuild = computed(() => this.found().hits.length > 0);
  protected readonly inSet = computed(() => this.found().hits.some((h) => h.set === this.setIndex()));

  protected readonly title = computed(() => {
    const p = this.payload();
    if (p?.mode === 'uncut') {
      return this.data.gameName(UNCUT_NAMES[this.uncutType()], 'items');
    }
    return p?.gem?.name ?? '';
  });

  protected readonly picture = computed(() => {
    const p = this.payload();
    if (p?.mode === 'uncut') return this.itemIcons.get(`${UNCUT_NAMES[this.uncutType()]} (Level ${p.uncut?.level || 1})`);
    return this.candidates().map((c) => this.iconOf(c)).find(Boolean) ?? '';
  });
  // Light behind the picture, in the gem's colour.
  protected readonly glow = computed(() => {
    const info = this.mode() === 'gem' ? this.candidates().map((c) => this.infoOf(c)).find(Boolean) : null;
    return GLOW[info?.color ?? 'white'];
  });
  protected readonly subtitle = computed(() => {
    if (this.state() !== 'ready') return '';
    if (this.mode() === 'uncut') {
      const level = this.payload()?.uncut?.level;
      const n = this.allOfType().count;
      const count = n ? this.i18n.t(n === 1 ? 'gemsov.inBuildN1' : 'gemsov.inBuildN', { n }) : '';
      return [level ? this.i18n.t('gemsov.cutLevel', { n: level }) : '', count].filter(Boolean).join(' · ');
    }
    if (!this.inSet()) return '';
    const groups = this.gemGroups().filter((g) => g.hit);
    if (groups.some((g) => g.gems.some((r) => r.hit && !r.support))) return this.i18n.t('gemsov.inBuild');
    return this.i18n.t(groups.length === 1 ? 'gemsov.inSkills1' : 'gemsov.inSkills', { n: groups.length });
  });

  protected readonly setLabel = computed(() => this.set()?.title || '');

  protected readonly gemGroups = computed<GroupView[]>(() => {
    const set = this.set();
    if (!set || this.mode() !== 'gem') return [];
    const rank = this.found().rank;
    const cands = this.candidates();
    const isHit = (name: string) => rank > 0 && cands.some((c) => matchRank(name, c) === rank);
    const views = set.groups.map((g, i) => this.groupView(g, i, isHit, groupGemNames(g)));
    const withGem = views.filter((v) => v.hit);
    return this.showAll() || !withGem.length ? views : withGem;
  });
  protected readonly hiddenGroups = computed(() => (this.set()?.groups.length ?? 0) - this.gemGroups().length);

  protected readonly cutViews = computed<GroupView[]>(() => {
    const set = this.set();
    if (!set || this.mode() !== 'uncut') return [];
    const type = this.uncutType();
    const isType = (name: string, support: boolean) => gemTypeOf({ name, support }, this.infoOf(name)) === type;
    return cutGroups(set, type, this.infoOf).map(({ index, group }) => {
      const view = this.groupView(group, index, () => false, gemsOfType([group], type, this.infoOf));
      return withHead({ ...view, gems: view.gems.map((r, i) => ({ ...r, enabled: r.enabled && isType(group.gems[i].name, group.gems[i].support) })) });
    });
  });

  protected readonly allOfType = computed(() => {
    const set = this.set();
    if (!set || this.mode() !== 'uncut') return { searches: [] as string[], split: false, tooLong: false, count: 0 };
    const groups = cutGroups(set, this.uncutType(), this.infoOf).map((g) => g.group);
    const names = gemsOfType(groups, this.uncutType(), this.infoOf);
    return { ...buildSearches(names.map((n) => this.gameName(n))), count: names.length };
  });

  private subs: (() => void)[] = [];
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.data.load().catch(() => undefined);
    void this.itemIcons.load();
    fetch('data/gem-names-pt.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { gems?: Record<string, string> } | null) => this.ptByEn.set(j?.gems ?? {}))
      .catch(() => undefined);
    fetch('data/gem-icons.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { names?: Record<string, string> } | null) => this.icons.set(j?.names ?? {}))
      .catch(() => undefined);
    this.subs.push(
      bridge.gems.onShow((p) => void this.show(p)),
      bridge.gems.onKey((k) => this.onKey(k)),
    );
  }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement as HTMLElement;
    this.ro = new ResizeObserver(() => this.reportSize());
    this.ro.observe(el);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
    if (this.pastedTimer) clearTimeout(this.pastedTimer);
  }

  private reportSize(): void {
    const card = (this.host.nativeElement as HTMLElement).querySelector('.gems') as HTMLElement | null;
    const p = this.payload();
    if (!card || !p || this.state() === 'loading') return;
    const r = card.getBoundingClientRect();
    const list = card.querySelector('.groups') as HTMLElement | null;
    const hidden = list ? list.scrollHeight - list.clientHeight : 0;
    bridge.gems.size(Math.ceil(r.width) + 8, Math.ceil(r.height + hidden) + 8, p.token);
  }

  // Reads the active build again: the player may have changed it.
  private async show(p: GemsShowPayload): Promise<void> {
    const seq = ++this.loadSeq;
    this.payload.set(p);
    this.showAll.set(false);
    this.pasted.set(false);
    this.state.set('loading');
    const [build, info] = await Promise.all([this.loadBuild(), this.loadInfo()]);
    if (seq !== this.loadSeq) return;
    if (!build.ok) return this.fail(build.code);
    this.build.set(build.data);
    // The gem setup works without gem types (no colours); uncut gems need them.
    if (!info.ok && p.mode === 'uncut') return this.fail(info.code);
    if (info.ok) this.info.set(info.data);
    const sets = this.sets();
    const active = Math.max(0, sets.findIndex((s) => s.active));
    this.setIndex.set(p.mode === 'gem' ? initialSet(sets, this.found().hits) : active);
    this.state.set('ready');
    this.afterRender();
  }

  private fail(code: string | undefined): void {
    this.errorText.set(this.pob.pob2ErrorText({ code }));
    this.state.set('error');
    this.afterRender();
  }

  private afterRender(): void {
    afterNextRender(() => this.reportSize(), { injector: this.injector });
  }

  private async loadBuild(): Promise<{ ok: true; data: PobBuildData } | { ok: false; code?: string }> {
    if (this.demo) return { ok: true, data: DEMO_BUILD };
    try {
      const res = await this.pob.buildData();
      return res.ok ? { ok: true, data: res.data } : { ok: false, code: res.code };
    } catch {
      return { ok: false, code: 'READ_FAILED' };
    }
  }

  private async loadInfo(): Promise<{ ok: true; data: Record<string, Pob2GemInfo> } | { ok: false; code?: string }> {
    if (this.demo) return { ok: true, data: DEMO_GEMS };
    const cached = this.info();
    if (cached) return { ok: true, data: cached };
    try {
      const res = await this.pob.gemsInfo();
      return res.ok ? { ok: true, data: res.data } : { ok: false, code: res.code };
    } catch {
      return { ok: false, code: 'POB2_READ_FAILED' };
    }
  }

  private gameName(en: string): string {
    return gameGemName(en, this.nameMode(), this.ptByEn());
  }

  private iconOf(en: string): string {
    const icons = this.icons();
    return icons[en.toLowerCase()] ?? icons[stripTier(en).toLowerCase()] ?? '';
  }

  private groupView(g: GroupLike, index: number, isHit: (name: string) => boolean, searchNames: string[]): GroupView {
    const gems: GemRow[] = g.gems.map((gem, i) => {
      const name = this.gameName(gem.name);
      return {
        key: `${index}:${i}`,
        name,
        color: this.infoOf(gem.name)?.color ?? 'white',
        support: gem.support || !!this.infoOf(gem.name)?.support,
        enabled: gem.enabled,
        level: gem.level,
        hit: isHit(gem.name),
        search: buildSearches([name]).searches[0] ?? '',
        icon: this.iconOf(gem.name),
      };
    });
    const { searches, split, tooLong } = buildSearches(searchNames.map((n) => this.gameName(n)));
    return withHead({
      key: `${this.setIndex()}:${index}`,
      title: g.label || g.slot || '',
      hit: gems.some((r) => r.hit),
      gems,
      searches,
      split,
      tooLong: tooLong || gems.some((r) => !r.search),
      head: null,
      rest: gems,
    });
  }

  // Read by the main process only while the overlay is open; the game still gets them.
  protected onKey(k: string): void {
    if (this.state() !== 'ready') return;
    const step = k === 'prev' ? -1 : k === 'next' ? 1 : 0;
    if (step) this.stepSet(step);
  }

  protected stepSet(step: number): void {
    this.setIndex.set(stepSet(this.sets().length, this.setIndex(), step));
    this.showAll.set(false);
    this.afterRender();
  }

  // A card already at screen height does not resize, so the observer would miss it.
  protected toggleAll(): void {
    this.showAll.update((v) => !v);
    this.afterRender();
  }

  protected pick(search: string): void {
    if (!search) return;
    bridge.gems.pick(search);
    this.pasted.set(true);
    if (this.pastedTimer) clearTimeout(this.pastedTimer);
    this.pastedTimer = setTimeout(() => this.pasted.set(false), PASTED_MS);
  }

  protected close(): void {
    bridge.gems.close();
  }

  protected setPinned(on: boolean): void {
    this.pinned.set(on);
    bridge.gems.pin(on);
  }

  protected dragStart(): void {
    bridge.gems.dragStart();
  }

  protected dragEnd(): void {
    bridge.gems.dragEnd();
  }
}
