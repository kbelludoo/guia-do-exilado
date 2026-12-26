import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TPipe } from '../i18n/i18n';
import { SelectComponent } from '../ui/select.component';
import { UpgradeSearchService } from './upgrade-search.service';

// Two columns in the item card; the search tab sets --cols for a single line.
@Component({
  selector: 'app-search-filters',
  imports: [TPipe, FormsModule, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div>
      <span>{{ 'pob.up.league' | t }}</span>
      <app-select [options]="s.leagueOptions()" [value]="s.league()" [sort]="false" [label]="'pob.up.league' | t" (valueChange)="s.leagueChoice.set($any($event))" />
    </div>
    <div>
      <span>{{ 'pob.up.listing' | t }}</span>
      <app-select [options]="s.tradeTypeOptions()" [value]="s.tradeType()" [sort]="false" [label]="'pob.up.listing' | t" (valueChange)="s.tradeType.set($any($event))" />
    </div>
    <label>
      <span>{{ 'pob.up.maxPrice' | t }}</span>
      <input type="number" min="0" [placeholder]="'pob.up.noLimit' | t" [ngModel]="s.maxPrice()" (ngModelChange)="s.maxPrice.set(s.numOrNull($event))" />
    </label>
    <div>
      <span>{{ 'pob.up.currency' | t }}</span>
      <app-select [options]="s.currencyOptions()" [value]="s.maxPriceType()" [sort]="false" [label]="'pob.up.currency' | t" (valueChange)="s.maxPriceType.set($any($event))" />
    </div>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: var(--cols, minmax(0, 1fr) minmax(0, 1fr));
      gap: 12px;
      align-items: end;
      min-width: 0;
      --select-min: 0;
      /* A long league name takes a second line instead of being cut. */
      --select-wrap: normal;
      --select-lh: 1.15;
    }
    :host > * {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      color: var(--muted);
      font-size: var(--fs-xs);
    }
    input {
      width: 100%;
      font-size: var(--fs-sm);
    }
  `,
})
export class SearchFiltersComponent {
  protected readonly s = inject(UpgradeSearchService);
}
