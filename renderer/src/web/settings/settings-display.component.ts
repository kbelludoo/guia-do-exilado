import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { UltrawideMode } from '../background/models';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { SelectComponent, type SelectOption } from '../ui/select.component';

const MODES: readonly UltrawideMode[] = ['auto', 'always', 'never'];

// Settings > Interface > Overlays: ultrawide mode (overlays inside the centred 16:9 area).
@Component({
  selector: 'app-settings-display',
  imports: [TPipe, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `
    <div class="set-row">
      <div class="set-label">
        <span class="t">{{ 'uw.title' | t }}</span>
        <span class="d">{{ 'uw.desc' | t }}</span>
      </div>
      <div class="set-ctrl">
        <app-select [options]="options()" [value]="mode()" [sort]="false" (valueChange)="setMode($event)" />
      </div>
    </div>
  `,
  styleUrl: './settings-sections.scss',
})
export class SettingsDisplayComponent {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);

  protected readonly mode = computed<UltrawideMode>(() => {
    const m = this.cfg.config().display?.ultrawide;
    return m && MODES.includes(m) ? m : 'auto';
  });
  protected readonly options = computed<SelectOption[]>(() => MODES.map((m) => ({ value: m, label: this.i18n.t('uw.mode.' + m) })));

  protected setMode(v: unknown): void {
    const m = MODES.find((x) => x === v) ?? 'auto';
    void this.cfg.patch('display', { ultrawide: m });
  }
}
