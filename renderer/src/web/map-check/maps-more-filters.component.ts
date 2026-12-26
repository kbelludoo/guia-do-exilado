import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { TPipe } from '../i18n/i18n';
import { FlagState, WaystoneRarity } from './waystone-trade';
import { WaystoneTradeService } from './waystone-trade.service';

type FlagKey = 'corrupted' | 'delirious' | 'sanctified';

const FLAGS: readonly { key: FlagKey; icon: string }[] = [
  { key: 'corrupted', icon: 'Vaal Orb' },
  { key: 'delirious', icon: 'Simulacrum Splinter' },
  { key: 'sanctified', icon: 'Omen of Sanctification' },
];
const FLAG_ORDER: readonly FlagState[] = ['any', 'yes', 'no'];
const RARITIES: readonly WaystoneRarity[] = ['any', 'normal', 'magic', 'rare'];

@Component({
  selector: 'app-maps-more-filters',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-more-filters.component.html',
  styleUrls: ['./maps-fields.scss', './maps-more-filters.component.scss'],
})
export class MapsMoreFiltersComponent {
  protected readonly data = inject(DataService);
  protected readonly trade = inject(WaystoneTradeService);
  protected readonly icons = inject(IconsService);

  protected readonly rarities = RARITIES;
  protected readonly flags = FLAGS;

  constructor() {
    void this.icons.load();
  }

  protected cycle(key: FlagKey): void {
    const cur = this.trade.filters()[key];
    this.trade.patchFilters({ [key]: FLAG_ORDER[(FLAG_ORDER.indexOf(cur) + 1) % FLAG_ORDER.length] });
  }

  protected setPriceMin(el: HTMLInputElement): void {
    const v = Math.max(0, Number(el.value) || 0);
    this.trade.patchFilters({ priceMin: v });
    el.value = v ? String(v) : '';
  }
}
