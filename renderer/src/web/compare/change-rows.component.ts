import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import type { Tone } from './compare-view';

export interface ChangeRow {
  key: string;
  label: string;
  cur: string;
  cand: string;
  delta: string;
  tone: Tone;
}

// Before → after, one line per number.
@Component({
  selector: 'app-change-rows',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (r of rows(); track r.key) {
      <div class="row" [class]="'t-' + r.tone">
        <span class="lbl">{{ r.label }}</span>
        <span>{{ r.cur }}</span>
        <app-icon name="arrowRight" [size]="13" />
        <b>{{ r.cand }}</b>
        <span class="delta">{{ r.delta }}</span>
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto 16px auto minmax(3.6rem, auto);
      align-items: center;
      gap: 8px;
      padding: 5px 0;
      border-bottom: 1px solid rgba(255, 255, 255, 0.05);
      color: var(--muted);
      font-size: var(--fs-sm);
      font-variant-numeric: tabular-nums;
    }
    .lbl {
      color: var(--text-2);
    }
    b {
      color: var(--title);
    }
    .delta {
      font-size: var(--fs-xs);
      font-weight: 700;
      text-align: right;
    }
    .t-pos .delta {
      color: var(--ok);
    }
    .t-neg .delta {
      color: var(--danger);
    }
  `,
})
export class ChangeRowsComponent {
  readonly rows = input.required<ChangeRow[]>();
}
