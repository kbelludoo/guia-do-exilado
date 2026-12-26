import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { EconomyAmountComponent } from './economy-amount.component';
import { EconomyChartComponent } from './economy-chart.component';
import { EcoItem, filterItems, sortRows, MONTH_BLOCKS, WEEK_BLOCKS } from './economy-history';
import { EconomyHistoryState } from './economy-history.state';
import { EconomyItemComponent } from './economy-item.component';
import { EconomySearchBoxComponent } from './economy-search-box.component';
import { EconomyState } from './economy.state';

type RateSort = 'vx' | 'p' | 'c24' | 'c7' | 'c30';

const PAGE = 120;

// "Cotações": hourly Currency Exchange history (30 days) of the selected league.
@Component({
  selector: 'app-economy-rates',
  imports: [TPipe, EconomyAmountComponent, EconomyChartComponent, EconomyItemComponent, EconomySearchBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-rates.component.html',
  styleUrls: ['./eco2.scss', './economy-rates.component.scss'],
})
export class EconomyRatesComponent {
  protected readonly h = inject(EconomyHistoryState);
  protected readonly eco = inject(EconomyState);

  protected readonly span = signal<7 | 30>(7);
  protected readonly chartSpan = signal<7 | 30>(30);
  protected readonly sortKey = signal<RateSort>('vx');
  protected readonly sortDesc = signal(true);
  // Another category or search starts from the first page.
  protected readonly shown = linkedSignal({ source: () => [this.h.rateCat(), this.h.rateText()], computation: () => PAGE });
  protected readonly picked = signal('');

  protected readonly rows = computed(() => {
    const list = filterItems(this.h.items(), { cat: this.h.searchingRates() ? '' : this.h.rateCat(), text: this.h.rateText() }, (n) => this.eco.nm(n));
    return sortRows(list, this.sortKey(), this.sortDesc());
  });

  protected readonly detail = computed<EcoItem | null>(() => this.rows().find((r) => r.id === this.picked()) ?? this.rows()[0] ?? null);

  protected readonly chart = computed(() => {
    const it = this.detail();
    if (!it) return null;
    const week = this.chartSpan() === 7;
    const blocks = week ? WEEK_BLOCKS : MONTH_BLOCKS;
    const series = it.s.slice(-blocks);
    const known = series.filter((v): v is number => v !== null);
    if (known.length < 2) return null;
    const volumes = it.sv.slice(-blocks);
    const traded = volumes.filter((v) => v > 0);
    return {
      series,
      volumes,
      change: week ? it.c7 : it.c30,
      format: (v: number) => this.eco.fmt(v),
      lo: Math.min(...known),
      hi: Math.max(...known),
      avgVol: traded.reduce((sum, v) => sum + v, 0) / Math.max(1, traded.length),
    };
  });

  protected readonly visible = computed(() => this.rows().slice(0, this.shown()));

  protected setSort(k: RateSort): void {
    if (this.sortKey() === k) this.sortDesc.update((d) => !d);
    else {
      this.sortKey.set(k);
      this.sortDesc.set(true);
    }
  }

  protected spark(it: EcoItem): string {
    return this.h.sparkPoints(it, this.span() === 7 ? WEEK_BLOCKS : MONTH_BLOCKS);
  }

  protected sparkUp(it: EcoItem): boolean {
    return ((this.span() === 7 ? it.c7 : it.c30) ?? it.c24 ?? 0) >= 0;
  }

  protected more(): void {
    this.shown.update((n) => n + PAGE);
  }
}
