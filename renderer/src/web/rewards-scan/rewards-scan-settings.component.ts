import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { LogWatcherService } from '../background/log-watcher.service';
import { hasConflict } from '../help/help-hotkeys';
import { HotkeyFieldComponent } from '../ui/hotkey-field.component';
import { SettingsState } from '../settings/settings.state';

const MAX_EXALTED = 100_000;

// Settings › General and interface.
@Component({
  selector: 'app-rewards-scan-settings',
  imports: [TPipe, IconComponent, HotkeyFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './rewards-scan-settings.component.html',
  styleUrl: '../settings/settings-sections.scss',
})
export class RewardsScanSettingsComponent {
  protected readonly state = inject(SettingsState);
  private cfg = inject(ConfigService);
  private data = inject(DataService);
  private icons = inject(IconsService);
  private log = inject(LogWatcherService);

  protected readonly refused = computed(() => hasConflict(this.cfg.config().hotkeys.rewardsScan ?? '', this.log.env().hotkeyConflicts ?? []));
  // A refused key opens the card; fixing it must not close it under the player.
  protected readonly open = linkedSignal<boolean, boolean>({ source: this.refused, computation: (bad, was) => bad || (was?.value ?? false) });

  constructor() {
    this.icons.load().catch(() => undefined);
  }

  protected isOpen(): boolean {
    return this.state.searching() || this.open();
  }

  protected c() {
    return this.cfg.config().rewardsScan;
  }

  protected exIcon(): string {
    return this.icons.get('Exalted Orb');
  }

  protected exName(): string {
    return this.data.gameName('Exalted Orb');
  }

  protected setEnabled(ev: Event): void {
    this.cfg.patch('rewardsScan', { enabled: (ev.target as HTMLInputElement).checked });
  }

  protected setMin(ev: Event): void {
    const n = Number((ev.target as HTMLInputElement).value);
    if (Number.isFinite(n) && n >= 0) this.cfg.patch('rewardsScan', { minExalted: Math.min(MAX_EXALTED, Math.round(n * 10) / 10) });
  }
}
