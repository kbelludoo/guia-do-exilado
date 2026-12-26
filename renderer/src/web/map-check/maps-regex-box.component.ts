import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { MapInfoService } from './map-info.service';
import { SEARCH_LIMIT } from './map-regex';
import { MapsState } from './maps.state';
import { WaystoneTradeService } from './waystone-trade.service';

// Smallest minimum that rounding can change.
const ROUND_FROM = 10;

// The regex text and everything the search had to leave out.
@Component({
  selector: 'app-maps-regex-box',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-regex-box.component.html',
  styleUrls: ['../stash-search/regex-search-panel.component.scss', './maps-regex-box.component.scss'],
})
export class MapsRegexBoxComponent {
  protected readonly state = inject(MapsState);
  protected readonly maps = inject(MapInfoService);
  private readonly trade = inject(WaystoneTradeService);

  readonly code = input(true);

  protected readonly limit = SEARCH_LIMIT;
  protected readonly text = computed(() => this.state.search().text);
  protected readonly fill = computed(() => Math.min(100, (this.text().length / this.limit) * 100));
  protected readonly canRound = computed(() => this.maps.searchPrefs().round || this.state.wanted().some((r) => r.min >= ROUND_FROM));

  private readonly plan = computed(() => this.trade.options(this.maps.searchPrefs(), this.trade.filters()));
  protected readonly leftOut = computed(() => this.names([...this.state.search().noToken, ...this.state.search().cut]));
  protected readonly noTrade = computed(() => this.names(this.plan().skipped));
  protected readonly onlyProp = computed(() => this.names([this.plan().onlyProp].filter(Boolean)));
  protected readonly mustProp = computed(() => this.names([this.plan().mustProp].filter(Boolean)));

  private names(ids: string[]): string {
    return ids.map((id) => this.maps.label(id)).join(', ');
  }
}
