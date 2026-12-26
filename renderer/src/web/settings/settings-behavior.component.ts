import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { SettingsState } from './settings.state';
import { SessionSettingsComponent } from '../map-check/session-settings.component';

@Component({
  selector: 'app-settings-behavior',
  imports: [TPipe, SessionSettingsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-behavior.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsBehaviorComponent {
  protected readonly state = inject(SettingsState);

  protected openItemLog(): void {
    void bridge.files.openItemLog();
  }
}
