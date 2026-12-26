import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import type { RunChart } from './history-view';

// Time of each run, with a red dot where the player died.
@Component({
  selector: 'app-run-chart',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './run-chart.component.scss',
  template: `
    <div role="img" [attr.aria-label]="'hist.chart' | t" [title]="'hist.chart' | t">
      <div class="plot">
        <svg viewBox="0 0 400 58" preserveAspectRatio="none" aria-hidden="true">
          <linearGradient id="run-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#c98a52" stop-opacity="0.32" />
            <stop offset="1" stop-color="#c98a52" stop-opacity="0" />
          </linearGradient>
          <polygon fill="url(#run-fade)" [attr.points]="'0,58 ' + data().points + ' 400,58'" />
          <polyline class="line" [attr.points]="data().points" />
        </svg>
        @for (d of data().deaths; track d.x) {
          <i class="death" [style.left.%]="d.x" [style.top.%]="d.y"></i>
        }
      </div>
      <div class="ends"><span>{{ from() }}</span><span>{{ to() }}</span></div>
    </div>
  `,
})
export class RunChartComponent {
  readonly data = input.required<RunChart>();
  readonly from = input.required<string>();
  readonly to = input.required<string>();
}
