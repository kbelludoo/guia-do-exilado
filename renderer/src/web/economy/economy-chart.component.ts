import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { I18n } from '../i18n/i18n';
import { priceChart } from './economy-history';

const HOUR = 3_600_000;

// Price chart of Prices, Rates and Flip. The labels are HTML, so they keep the text size at any width.
@Component({
  selector: 'app-eco-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (chart(); as c) {
      <div class="plot" [class.fall]="falling()" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          @for (g of c.grid; track g.y) {
            <line class="grid" x1="0" x2="100" [attr.y1]="g.y" [attr.y2]="g.y" />
          }
          @for (b of c.bars; track $index) {
            <rect class="bar" [attr.x]="b.x" [attr.y]="100 - b.h" [attr.width]="b.w" [attr.height]="b.h" />
          }
          <path class="area" [attr.d]="c.area" />
          <path class="line" [attr.d]="c.line" />
        </svg>
        <i [style.left.%]="c.dot.x" [style.top.%]="c.dot.y"></i>
        @for (g of c.grid; track g.y) {
          <span [style.top.%]="g.y">{{ format()(g.value) }}</span>
        }
      </div>
      <div class="days" aria-hidden="true">
        @for (d of days(); track $index) {
          <span>{{ d }}</span>
        }
      </div>
    }
  `,
  styleUrl: './economy-chart.component.scss',
})
export class EconomyChartComponent {
  readonly series = input.required<readonly (number | null)[]>();
  readonly volumes = input<readonly number[]>([]);
  // The change written beside the chart, so the color always agrees with it.
  readonly change = input<number | null>(null);
  readonly hoursPerPoint = input(24);
  readonly format = input.required<(v: number) => string>();

  private i18n = inject(I18n);

  protected readonly chart = computed(() => priceChart(this.series(), this.volumes()));

  protected readonly falling = computed(() => {
    const known = this.series().filter((v): v is number => v !== null);
    return (this.change() ?? known[known.length - 1] - known[0]) < 0;
  });

  protected readonly days = computed(() => {
    const count = this.series().length - (this.chart()?.skipped ?? 0);
    return [count - 1, (count - 1) / 2, 0].map((back) =>
      new Date(Date.now() - back * this.hoursPerPoint() * HOUR).toLocaleDateString(this.i18n.locale(), { day: '2-digit', month: 'short' }).replace('.', ''),
    );
  });
}
