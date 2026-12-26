import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { MapsState } from './maps.state';
import { TIER_MAX, TIER_MIN } from './waystone-trade';
import { WaystoneTradeService } from './waystone-trade.service';

// League, tier and price of the Trade search; each screen lays the fields out its own way.
@Component({
  selector: 'app-maps-filters',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-filters.component.html',
  styleUrl: './maps-fields.scss',
})
export class MapsFiltersComponent {
  protected readonly state = inject(MapsState);
  protected readonly trade = inject(WaystoneTradeService);
  private readonly data = inject(DataService);

  protected readonly tierMin = TIER_MIN;
  protected readonly tierMax = TIER_MAX;

  constructor() {
    void this.trade.load();
  }

  // The current league stays listed even before the list loads (or offline).
  protected readonly leagueOptions = computed<SelectOption[]>(() => {
    const cur = this.trade.league();
    const opts = this.trade.leagues().map((l) => ({ value: l.id, label: l.text }));
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  protected readonly currencyOptions = computed<SelectOption[]>(() => {
    const opts = this.trade.currencies().map((c) => ({ value: c.id, label: this.data.gameName(c.text), image: this.trade.currencyImage(c) }));
    const cur = this.trade.filters().priceCurrency;
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  // Filters in use behind "More filters", so they are never forgotten there.
  protected readonly hiddenCount = computed(() => {
    const f = this.trade.filters();
    return [f.rarity !== 'any', f.priceMin > 0, f.corrupted !== 'any', f.delirious !== 'any', f.sanctified !== 'any'].filter(Boolean).length;
  });

  protected setTier(key: 'tierMin' | 'tierMax', el: HTMLInputElement): void {
    const fallback = key === 'tierMin' ? TIER_MIN : TIER_MAX;
    const v = Math.min(TIER_MAX, Math.max(TIER_MIN, Math.round(Number(el.value) || fallback)));
    const f = this.trade.filters();
    if (key === 'tierMin') this.trade.patchFilters({ tierMin: v, tierMax: Math.max(v, f.tierMax) });
    else this.trade.patchFilters({ tierMax: v, tierMin: Math.min(v, f.tierMin) });
    el.value = String(v);
  }

  protected setPriceMax(el: HTMLInputElement): void {
    const v = Math.max(0, Number(el.value) || 0);
    this.trade.patchFilters({ priceMax: v });
    el.value = v ? String(v) : '';
  }
}
