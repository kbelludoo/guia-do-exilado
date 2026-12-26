import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { EconomyAmountComponent } from './economy-amount.component';
import { EconomyChartComponent } from './economy-chart.component';
import { EcoPair, WEEK_BLOCKS } from './economy-history';
import { EconomyHistoryState } from './economy-history.state';
import { EconomyRouteComponent } from './economy-route.component';
import { EconomyState } from './economy.state';

const MAX_LOOPS = 3;

// Side panel of Flip for one item: buy at, sell at, the week and the loops that use it.
@Component({
  selector: 'app-economy-flip-item',
  imports: [TPipe, EconomyAmountComponent, EconomyChartComponent, EconomyRouteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-flip-item.component.html',
  styleUrls: ['./eco2.scss', './economy-flip-panel.scss'],
})
export class EconomyFlipItemComponent {
  readonly id = input.required<string>();
  readonly pair = input<EcoPair | null>(null);

  protected readonly h = inject(EconomyHistoryState);
  protected readonly eco = inject(EconomyState);
  private i18n = inject(I18n);

  protected readonly item = computed(() => this.h.byId().get(this.id()) ?? null);
  protected readonly loops = computed(() => (this.h.summary()?.loops ?? []).filter((l) => l.steps.includes(this.id())).slice(0, MAX_LOOPS));
  protected readonly series = computed(() => {
    const week = this.item()?.s.slice(-WEEK_BLOCKS) ?? [];
    return week.filter((v) => v !== null).length > 1 ? week : [];
  });
  protected readonly format = (v: number): string => this.eco.fmt(v);

  protected hits(p: EcoPair): string {
    return this.i18n.t('eco2.flip.hits', { n: p.hits, of: Math.max(p.seen, p.hits) });
  }
}
