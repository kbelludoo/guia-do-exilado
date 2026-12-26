import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { EconomyAmountComponent } from './economy-amount.component';
import { EcoLoop } from './economy-history';
import { EconomyHistoryState } from './economy-history.state';
import { EconomyState } from './economy.state';

// The trades of a loop in one line: 100 A → 2 B → 108 A.
@Component({
  selector: 'app-eco-route',
  imports: [EconomyAmountComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (id of loop().steps; track $index; let i = $index) {
      @if (i) {
        <span class="arrow">→</span>
      }
      <app-eco-amount [text]="eco.fmt(loop().amounts[i])" [src]="h.itemIcon(id)" [name]="h.name(id)" />
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 2px 5px;
      color: var(--title);
    }
    .arrow {
      color: var(--copper-2);
    }
  `,
})
export class EconomyRouteComponent {
  readonly loop = input.required<EcoLoop>();
  protected readonly h = inject(EconomyHistoryState);
  protected readonly eco = inject(EconomyState);
}
