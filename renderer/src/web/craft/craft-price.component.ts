import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { EconomyAmountComponent } from '../economy/economy-amount.component';
import { TPipe } from '../i18n/i18n';
import { CraftDataService } from './craft-data.service';
import { CraftState } from './craft.state';

// Price of a material (or of a given total) with the picture of its currency.
@Component({
  selector: 'app-craft-price',
  imports: [EconomyAmountComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (value(); as v) {
      <app-eco-amount [text]="v" [src]="state.icon(orb())" [name]="state.shown(orb())" />
    } @else {
      {{ (cd.pricesLoading() ? 'busy.price' : 'craft.noPrice') | t }}
    }
  `,
})
export class CraftPriceComponent {
  protected readonly cd = inject(CraftDataService);
  protected readonly state = inject(CraftState);
  readonly name = input('');
  readonly amount = input<number | null>(null);
  readonly orb = input<'Exalted Orb' | 'Divine Orb'>('Exalted Orb');

  protected readonly value = computed(() => {
    const n = this.name() ? (this.cd.info1(this.name())?.ex ?? null) : this.amount();
    return n === null ? '' : this.state.fmt(n);
  });
}
