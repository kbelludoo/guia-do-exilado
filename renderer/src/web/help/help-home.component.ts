import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { HelpNavService } from './help-nav.service';
import { HelpTopKeysComponent } from './help-top-keys.component';

// Four doors and the hotkeys used the most; everything else is one click inside.
@Component({
  selector: 'app-help-home',
  imports: [TPipe, IconComponent, HelpTopKeysComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './help-home.component.html',
  styleUrls: ['./shared.scss', './help-home.component.scss'],
})
export class HelpHomeComponent {
  protected readonly nav = inject(HelpNavService);
  private readonly cfg = inject(ConfigService);
  // The player's own price check key.
  protected readonly priceKey = computed(() => this.cfg.config().hotkeys.priceLocked.split('+').filter(Boolean));
}
