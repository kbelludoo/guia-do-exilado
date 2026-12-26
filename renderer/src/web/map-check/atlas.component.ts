import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { DEAD, activeFilter, capital, clock, dayLabel, filterRuns, finishedRuns, hourLabel, lastVsAvg, levelChips, mapRows, runChart, runStats, waystoneIcon } from './history-view';
import { AtlasMap, MapTrackerService, bossLabel } from './map-tracker.service';
import { RunChartComponent } from './run-chart.component';

const MAX_ROWS = 400;

@Component({
  selector: 'app-atlas',
  imports: [TPipe, IconComponent, RunChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './atlas.component.html',
  styleUrls: ['../patrimony/patrimony.component.scss', './history.scss'],
})
export class AtlasComponent {
  private i18n = inject(I18n);
  private injector = inject(Injector);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private data = inject(DataService);
  protected readonly tracker = inject(MapTrackerService);

  protected readonly query = signal('');
  protected readonly follow = signal(true);
  // '' = every map.
  private readonly picked = signal('');
  private readonly filter = signal('');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  protected readonly DEAD = DEAD;
  protected readonly clock = clock;
  protected readonly icon = waystoneIcon;
  protected readonly capital = capital;

  private readonly runs = computed(() => finishedRuns(this.tracker.maps(), this.tracker.runs()));
  protected readonly allStats = computed(() => runStats(this.runs()));
  protected readonly done = computed(() => mapRows(this.tracker.maps(), this.runs()));
  private readonly todo = computed(() => {
    const done = new Set(this.done().map((r) => r.map.id));
    return this.tracker.maps().filter((m) => !done.has(m.id));
  });
  protected readonly shownDone = computed(() => this.done().filter((r) => this.matches(r.map)));
  protected readonly shownTodo = computed(() => this.todo().filter((m) => this.matches(m)));

  protected readonly open = computed<AtlasMap | null>(() => {
    const here = this.tracker.current();
    if (this.follow() && here) return here;
    return this.tracker.maps().find((m) => m.id === this.picked()) ?? null;
  });

  // Runs of the open map (or of all), before the level filter.
  protected readonly scope = computed(() => {
    const map = this.open();
    return map ? this.runs().filter((r) => r.mapId === map.id) : this.runs();
  });
  protected readonly levels = computed(() => levelChips(this.scope()));
  protected readonly deathRuns = computed(() => filterRuns(this.scope(), DEAD).length);
  protected readonly active = computed(() => activeFilter(this.filter(), this.scope()));
  private readonly filtered = computed(() => filterRuns(this.scope(), this.active()));

  protected readonly stats = computed(() => runStats(this.filtered()));
  protected readonly chart = computed(() => runChart(this.filtered()));
  protected readonly lastRun = computed(() => {
    const runs = this.filtered();
    const diff = lastVsAvg(runs);
    return diff === null ? null : { diff, at: runs[runs.length - 1].at };
  });
  protected readonly mapTable = computed(() => mapRows(this.tracker.maps(), this.filtered()).filter((r) => this.matches(r.map)));
  protected readonly runTable = computed(() => this.filtered().slice(-MAX_ROWS).reverse());

  protected pick(id: string): void {
    this.picked.set(id);
    this.filter.set('');
    this.follow.set(false);
    this.toTop();
  }

  // The table goes away with the clicked name in it: the focus moves to the same map in the list.
  protected openRow(id: string): void {
    this.pick(id);
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.tb.sel .pick')?.focus(), { injector: this.injector });
  }

  // Turning it off stays on the map that is on screen.
  protected setFollow(on: boolean): void {
    if (!on) this.picked.set(this.open()?.id ?? '');
    this.follow.set(on);
  }

  protected setFilter(id: string): void {
    this.filter.set(this.active() === id ? '' : id);
    this.toTop();
  }

  protected times(n: number): string {
    return n === 1 ? this.i18n.t('atlas.times.one') : this.i18n.t('atlas.times', { n });
  }

  protected name(m: AtlasMap): string {
    return this.data.gameName(m.name, 'areas');
  }

  protected boss(m: AtlasMap): string {
    return m.boss ? bossLabel(m.boss) : this.i18n.t('atlas.noBoss');
  }

  protected range(c: { min: number; max: number }): string {
    return this.i18n.t('atlas.level', { n: c.min === c.max ? c.min : `${c.min}–${c.max}` });
  }

  protected day(ms: number): string {
    return dayLabel(this.i18n, ms);
  }

  protected when(ms: number): string {
    return `${this.day(ms)}, ${hourLabel(this.i18n, ms)}`;
  }

  protected vsAvg(diff: number): string {
    if (!diff) return this.i18n.t('atlas.same');
    return this.i18n.t(diff < 0 ? 'atlas.faster' : 'atlas.slower', { t: clock(Math.abs(diff)) });
  }

  protected signed(diff: number): string {
    return `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${clock(Math.abs(diff))}`;
  }

  protected clear(): void {
    if (confirm(this.i18n.t('atlas.clearConfirm'))) this.tracker.clear();
  }

  private matches(m: AtlasMap): boolean {
    const q = this.query().trim().toLowerCase();
    return !q || m.name.toLowerCase().includes(q) || this.name(m).toLowerCase().includes(q) || (m.boss ?? '').toLowerCase().includes(q);
  }

  private toTop(): void {
    this.list()?.nativeElement.scrollTo({ top: 0 });
  }
}
