import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, output, signal } from '@angular/core';
import { tradeSiteUrl } from '../background/trade-site';
import { bridge, type PobTraderResultItem } from '../background/bridge';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { WaystoneTradeService } from '../map-check/waystone-trade.service';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { GearStripComponent } from './gear-strip.component';
import { ListingPanelComponent } from './listing-panel.component';
import { SORT_MODES, cannotWear, sortListings } from './listings';
import { PobUpgradeStore } from './pob-upgrade.store';
import { SearchFiltersComponent } from './search-filters.component';
import { SearchOptionsComponent } from './search-options.component';
import { SearchStatusComponent } from './search-status.component';
import { UpgradeSearchService } from './upgrade-search.service';
import { UpgraderGearService } from './upgrader-gear.service';

@Component({
  selector: 'app-search-tab',
  imports: [TPipe, IconComponent, SelectComponent, GearStripComponent, ListingPanelComponent, SearchFiltersComponent, SearchOptionsComponent, SearchStatusComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './search-tab.component.html',
  styleUrl: './search-tab.component.scss',
})
export class SearchTabComponent {
  protected readonly search = inject(UpgradeSearchService);
  protected readonly gear = inject(UpgraderGearService);
  private readonly store = inject(PobUpgradeStore);
  private readonly trade = inject(WaystoneTradeService);
  private readonly data = inject(DataService);
  private readonly i18n = inject(I18n);
  readonly testItem = output<string>();

  protected readonly cannotWear = cannotWear;
  protected readonly options = signal(false);
  protected readonly weightsOpen = signal(false);
  protected readonly copied = linkedSignal({ source: this.search.result, computation: () => false });
  protected readonly sortMode = this.store.sortMode;
  protected readonly sortOptions = computed<SelectOption[]>(() => SORT_MODES.map((v) => ({ value: v, label: this.i18n.t('pob.up.sort.' + v) })));

  protected readonly items = computed(() => sortListings(this.search.result()?.items ?? [], this.sortMode()));
  protected readonly active = computed(() => this.items().find((x) => x.id === this.store.selectedId()) ?? this.items()[0] ?? null);

  protected toggleOptions(): void {
    this.options.update((v) => !v);
    if (this.options()) this.search.openOptions();
  }

  protected select(id: string): void {
    this.store.selectedId.set(id);
  }

  protected image(it: PobTraderResultItem): string {
    return it.card.icon || this.gear.baseImage(it.base_name);
  }

  protected name(it: PobTraderResultItem): string {
    return this.search.itemName(it.name) || this.search.itemName(it.base_name);
  }

  protected price(it: PobTraderResultItem): { amount: string; img: string; name: string } | null {
    if (it.price_amount === null || !it.price_currency) return null;
    const cur = this.trade.currencies().find((c) => c.id === it.price_currency);
    return { amount: this.search.fmtNum(it.price_amount), img: cur ? this.trade.currencyImage(cur) : '', name: cur ? this.data.gameName(cur.text) : it.price_currency };
  }

  protected openSite(url: string): void {
    void bridge.files.openExternal(tradeSiteUrl(url, this.data.namesMode()));
  }

  protected copyLink(url: string): void {
    void bridge.clipboard.write(url);
    this.copied.set(true);
  }
}
