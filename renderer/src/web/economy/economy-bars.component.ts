import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';

// Confidence from 1 to 4.
@Component({
  selector: 'app-eco-bars',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span role="img" [attr.aria-label]="('eco2.confidence' | t) + ': ' + value() + '/' + levels.length">
      @for (n of levels; track n) {
        <i [class.on]="n <= value()"></i>
      }
    </span>
  `,
  styles: `
    span {
      display: inline-flex;
      gap: 2px;
      vertical-align: -1px;
    }
    i {
      width: 6px;
      height: 12px;
      border-radius: 1px;
      background: #3a332b;
    }
    .on {
      background: var(--copper-2);
    }
  `,
})
export class EconomyBarsComponent {
  readonly value = input.required<number>();
  protected readonly levels = [1, 2, 3, 4];
}
