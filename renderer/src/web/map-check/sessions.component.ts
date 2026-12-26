import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { capital, clock, dayLabel, hourLabel, perHourDelta, runChart, waystoneIcon } from './history-view';
import { RunChartComponent } from './run-chart.component';
import { MapSession, SessionMap, TimeKind, formatDuration, timeShares } from './session-core';
import { SessionTrackerService } from './session-tracker.service';

const TIME_PICS: readonly { kind: TimeKind; img: string }[] = [
  { kind: 'map', img: 'icons/misc/Waystone_Tier_15.png' },
  { kind: 'hideout', img: 'icons/game/hideout.png' },
  { kind: 'town', img: 'icons/game/town2.png' },
  { kind: 'loading', img: 'icons/game/portal.png' },
];

@Component({
  selector: 'app-sessions',
  imports: [TPipe, IconComponent, RunChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sessions.component.html',
  styleUrls: ['../patrimony/patrimony.component.scss', './history.scss'],
})
export class SessionsComponent {
  protected readonly svc = inject(SessionTrackerService);
  private i18n = inject(I18n);

  private readonly picked = signal<string | null>(null);
  protected readonly query = signal('');
  protected readonly csvDone = signal(false);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('list');

  protected readonly timePics = TIME_PICS;
  protected readonly dur = formatDuration;
  protected readonly clock = clock;
  protected readonly icon = waystoneIcon;

  protected readonly list = computed<MapSession[]>(() => {
    const cur = this.svc.current();
    return cur ? [cur, ...this.svc.sessions()] : this.svc.sessions();
  });

  protected readonly rows = computed(() =>
    this.list().map((s) => {
      const maps = this.svc.mapsOf(s);
      return { s, maps: maps.length, topLevel: Math.max(0, ...maps.map((m) => m.level)), perHour: this.svc.summaryOf(s).perHour };
    }),
  );

  private readonly index = computed(() =>
    Math.max(
      0,
      this.list().findIndex((s) => s.id === this.picked()),
    ),
  );
  protected readonly selected = computed<MapSession | null>(() => this.list()[this.index()] ?? null);
  protected readonly row = computed(() => this.rows()[this.index()]);
  protected readonly delta = computed(() => perHourDelta(this.rows(), this.index()));

  protected readonly sum = computed(() => {
    const s = this.selected();
    return s ? this.svc.summaryOf(s) : null;
  });

  protected readonly shares = computed(() => {
    const s = this.selected();
    return s ? timeShares(s.time) : null;
  });

  private readonly maps = computed(() => {
    const s = this.selected();
    return s ? this.svc.mapsOf(s) : [];
  });
  protected readonly chart = computed(() => runChart(this.maps()));

  // Newest first.
  protected readonly table = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.maps()
      .filter((m) => !q || this.name(m).toLowerCase().includes(q))
      .reverse();
  });

  constructor() {
    // "See details" on the end-of-session card.
    effect(() => {
      const id = this.svc.openRequest();
      if (!id) return;
      untracked(() => {
        this.pick(id);
        this.svc.openRequest.set(null);
      });
    });
  }

  protected pick(id: string): void {
    this.picked.set(id);
    this.query.set('');
    this.scroller()?.nativeElement.scrollTo({ top: 0 });
  }

  protected day(s: MapSession): string {
    return capital(dayLabel(this.i18n, s.start));
  }

  protected hours(s: MapSession): string {
    return `${this.hour(s.start)} – ${this.svc.isOpen(s) ? this.i18n.t('sess.now') : this.hour(s.end)}`;
  }

  protected hour(ms: number): string {
    return hourLabel(this.i18n, ms);
  }

  protected mapCount(n: number): string {
    return n === 1 ? this.i18n.t('sess.mapsN.one') : this.i18n.t('sess.mapsN', { n });
  }

  protected pace(n: number): string {
    return n === 1 ? this.i18n.t('sess.perHourN.one') : this.i18n.t('sess.perHourN', { n: this.num(n) });
  }

  protected levelsUp(n: number): string {
    return n === 1 ? this.i18n.t('sess.up.one') : this.i18n.t('sess.up', { n });
  }

  protected name(m: SessionMap): string {
    return this.svc.mapName(m.mapId);
  }

  protected num(n: number): string {
    return n.toLocaleString(this.i18n.locale(), { maximumFractionDigits: 1 });
  }

  protected deltaText(d: number): string {
    return d ? this.i18n.t('sess.delta', { n: `${d > 0 ? '+' : '−'}${this.num(Math.abs(d))}` }) : this.i18n.t('sess.delta.same');
  }

  protected async exportCsv(): Promise<void> {
    try {
      await this.svc.exportCsv();
      this.csvDone.set(true);
    } catch {
      this.csvDone.set(false);
    }
  }

  protected clear(): void {
    if (confirm(this.i18n.t('sess.clearConfirm'))) this.svc.clear();
  }
}
