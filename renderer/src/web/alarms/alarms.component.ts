import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18n, TPipe } from '../i18n/i18n';
import { type Alarm, type AlarmPreset, PRESET_ICONS, ToolsService, clock, hhmm, nextAt, shortDur } from '../tools/tools.service';
import { ClickOutsideDirective } from '../ui/click-outside.directive';
import { IconComponent } from '../ui/icon.component';

const MAX_MIN = 999;
const HINT_TICK_MS = 15_000;

type Mode = 'in' | 'at';

interface Draft {
  label: string;
  min: number;
  icon: string;
  // Time of day in minutes.
  at: number | null;
}

// The editor has no seconds field.
const editorMin = (secs: number) => Math.max(1, Math.round(secs / 60));
const clampInt = (v: unknown, max: number) => Math.min(max, Math.max(0, Math.floor(+(v as number) || 0)));

@Component({
  selector: 'app-alarms',
  imports: [ClickOutsideDirective, TPipe, FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './alarms.component.html',
  styleUrls: ['../tools/tool-panels.scss', './alarms.component.scss'],
})
export class AlarmsComponent {
  protected tools = inject(ToolsService);
  private i18n = inject(I18n);

  protected readonly quick = [1, 5, 10, 15, 30, 60];
  protected readonly icons = PRESET_ICONS;
  protected readonly mode = signal<Mode>('in');
  protected readonly label = signal('');

  protected readonly minutes = signal(15);
  protected readonly seconds = signal(0);
  protected readonly total = computed(() => this.minutes() * 60 + this.seconds());

  protected readonly atHour = signal((new Date().getHours() + 1) % 24);
  protected readonly atMin = signal(0);
  private readonly nowMin = signal(Date.now());
  protected readonly atInfo = computed(() => {
    const { endsAt, tomorrow } = nextAt(this.atHour() * 60 + this.atMin(), this.nowMin());
    return { time: hhmm(endsAt), tomorrow, left: shortDur(Math.max(60, Math.ceil((endsAt - this.nowMin()) / 60_000) * 60)) };
  });

  protected readonly inAt = computed(() => hhmm(this.nowMin() + this.total() * 1000));

  // The ones ringing come first.
  protected readonly active = computed(() => [...this.tools.alarms()].sort((a, b) => Number(b.state === 'ringing') - Number(a.state === 'ringing')));

  protected readonly editing = signal<string | null>(null);
  // Saved alarm with its "..." menu open.
  protected readonly menuId = signal('');
  protected readonly draft = signal<Draft>({ label: '', min: 5, icon: 'timer', at: null });

  protected readonly clock = clock;
  protected readonly pad = (n: number) => String(n).padStart(2, '0');

  constructor() {
    const t = setInterval(() => this.nowMin.set(Date.now()), HINT_TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }

  protected setMode(m: Mode): void {
    this.nowMin.set(Date.now());
    this.mode.set(m);
  }

  protected setQuick(m: number): void {
    this.minutes.set(m);
    this.seconds.set(0);
  }

  protected setMin(v: unknown): void {
    this.minutes.set(clampInt(v, MAX_MIN));
  }

  protected setSec(v: unknown): void {
    this.seconds.set(clampInt(v, 59));
  }

  protected setAtHour(v: unknown): void {
    this.atHour.set(clampInt(v, 23));
  }

  protected setAtMin(v: unknown): void {
    this.atMin.set(clampInt(v, 59));
  }

  protected wheel(ev: WheelEvent, field: 'min' | 'sec' | 'hour' | 'atMin'): void {
    ev.preventDefault();
    const d = ev.deltaY < 0 ? 1 : -1;
    if (field === 'min') this.setMin(this.minutes() + d);
    else if (field === 'sec') this.setSec(this.seconds() + d * 5);
    else if (field === 'hour') this.atHour.set((this.atHour() + d + 24) % 24);
    else this.atMin.set((this.atMin() + d * 5 + 60) % 60);
  }

  protected canStart(): boolean {
    return this.mode() === 'at' || this.total() >= 1;
  }

  protected start(): void {
    if (!this.canStart()) return;
    if (this.mode() === 'at') this.tools.addAlarmAt(this.atHour() * 60 + this.atMin(), this.label(), 'clock');
    else this.tools.addAlarm(this.total() * 1000, this.label());
    this.label.set('');
  }

  protected saveCurrent(): void {
    if (!this.canStart()) return;
    if (this.mode() === 'at') this.tools.savePreset({ label: this.label(), secs: 60, icon: 'clock', at: this.atHour() * 60 + this.atMin() });
    else this.tools.savePreset({ label: this.label(), secs: this.total(), icon: 'timer' });
  }

  protected left(a: Alarm): number {
    return this.tools.leftOf(a);
  }

  protected pct(a: Alarm): number {
    return this.tools.pctOf(a);
  }

  protected alarmIcon(a: Alarm): string {
    return a.icon || (a.at ? 'clock' : 'hourglass');
  }

  protected alarmTime(a: Alarm): string {
    if (a.at && a.endsAt !== null) return hhmm(a.endsAt);
    return clock(this.left(a));
  }

  protected alarmSub(a: Alarm): string {
    if (a.state === 'ringing') return this.tools.ringDetail(a);
    if (a.at && a.endsAt !== null) {
      const day = new Date(a.endsAt).toDateString() === new Date(this.tools.now()).toDateString() ? 'tools.today' : 'tools.tomorrow';
      return `${this.i18n.t(day)} · ${this.i18n.t('tools.setTime')}`;
    }
    return `${this.i18n.t('tools.timerKind')} · ${shortDur(Math.round(a.total / 1000))}`;
  }

  protected presetTime(p: AlarmPreset): string {
    return p.at !== undefined ? this.i18n.t('tools.atTime', { t: hhmm(p.at, true) }) : shortDur(p.secs);
  }

  protected closeMenu(id: string): void {
    if (this.menuId() === id) this.menuId.set('');
  }

  protected editPreset(p: AlarmPreset): void {
    this.menuId.set('');
    this.draft.set({ label: this.tools.presetLabel(p), min: editorMin(p.secs), icon: p.icon, at: p.at ?? null });
    this.editing.set(p.id);
  }

  protected setDraftMin(v: unknown): void {
    this.patchDraft({ min: clampInt(v, MAX_MIN) || 1 });
  }

  // Past the limit the kept number may not change, so the field would go on showing what was typed.
  protected fixField(ev: Event, max: number): void {
    const el = ev.target as HTMLInputElement;
    if (+el.value > max || +el.value < 0) el.value = String(clampInt(el.value, max));
  }

  protected patchDraft(patch: Partial<Draft>): void {
    this.draft.update((d) => ({ ...d, ...patch }));
  }

  protected draftAtHour(v: unknown): void {
    const at = this.draft().at ?? 0;
    this.patchDraft({ at: clampInt(v, 23) * 60 + (at % 60) });
  }

  protected draftAtMin(v: unknown): void {
    const at = this.draft().at ?? 0;
    this.patchDraft({ at: Math.floor(at / 60) * 60 + clampInt(v, 59) });
  }

  protected savePreset(): void {
    const d = this.draft();
    const old = this.tools.presets().find((p) => p.id === this.editing());
    if (!old) return this.editing.set(null);
    // Unchanged minutes keep the saved seconds (e.g. 1 min 30 s).
    const secs = d.min === editorMin(old.secs) ? old.secs : Math.max(1, d.min) * 60;
    this.tools.savePreset({ id: old.id, label: d.label, secs, icon: d.icon, at: d.at ?? undefined });
    this.editing.set(null);
  }
}
