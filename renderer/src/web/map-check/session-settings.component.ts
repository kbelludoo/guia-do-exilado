import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { clampIdleEnd } from './session-core';

const IDLE_CHOICES = [15, 30, 45, 60, 90, 120];

// Settings > Interface > Behaviour: end-of-session card and when a session ends.
@Component({
  selector: 'app-session-settings',
  imports: [TPipe, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <label class="set-row">
      <div class="set-label">
        <span class="t">{{ 'sess.set.summary' | t }}</span>
        <span class="d">{{ 'sess.set.summary.d' | t }}</span>
      </div>
      <div class="set-ctrl"><input type="checkbox" class="toggle" [checked]="summary()" (change)="setSummary($event)" /></div>
    </label>
    <div class="set-row">
      <div class="set-label">
        <span class="t">{{ 'sess.set.idle' | t }}</span>
        <span class="d">{{ 'sess.set.idle.d' | t }}</span>
      </div>
      <div class="set-ctrl">
        <app-select [options]="idleOptions()" [value]="idleMin()" [sort]="false" (valueChange)="setIdle($event)" />
      </div>
    </div>
  `,
  styleUrl: '../settings/settings-sections.scss',
})
export class SessionSettingsComponent {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);

  protected readonly summary = computed(() => this.cfg.config().sessions?.summary !== false);
  protected readonly idleMin = computed(() => clampIdleEnd(this.cfg.config().sessions?.idleMin));
  protected readonly idleOptions = computed<SelectOption[]>(() => {
    const list = IDLE_CHOICES.includes(this.idleMin()) ? IDLE_CHOICES : [...IDLE_CHOICES, this.idleMin()].sort((a, b) => a - b);
    return list.map((n) => ({ value: n, label: this.i18n.t('sess.set.min', { n }) }));
  });

  protected setSummary(ev: Event): void {
    void this.cfg.patch('sessions', { summary: (ev.target as HTMLInputElement).checked });
  }

  protected setIdle(v: unknown): void {
    void this.cfg.patch('sessions', { idleMin: clampIdleEnd(v) });
  }
}
