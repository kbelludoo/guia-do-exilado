import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { pobInstallState, pobInstallText } from '../background/pob-install';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { SettingsState } from './settings.state';
import { shortPath } from './short-path';

@Component({
  selector: 'app-settings-pob',
  imports: [BusyDirective, TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-pob.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsPobComponent {
  protected readonly state = inject(SettingsState);
  protected readonly pob = inject(PobService);
  private i18n = inject(I18n);
  private router = inject(Router);

  protected readonly candidateOptions = computed<SelectOption[]>(() =>
    (this.pob.discovery()?.candidates ?? []).map((c) => ({ value: c.path, label: c.display })),
  );

  protected readonly installState = computed(() => pobInstallState(this.pob));
  protected readonly installText = computed(() => pobInstallText(this.pob, this.i18n));

  constructor() {
    if (this.pob.pobConfig().pobPath && !this.pob.validation()) void this.pob.validatePath();
  }

  protected readonly shortPath = shortPath;

  protected openTool(): void {
    void this.router.navigateByUrl('/upgrader');
  }
}
