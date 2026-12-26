import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { EconomyAmountComponent } from './economy-amount.component';
import { EcoLoop, loopSteps } from './economy-history';
import { EconomyHistoryState } from './economy-history.state';
import { EconomyState } from './economy.state';

// Side panel of Flip for one loop: the trades to make, in order.
@Component({
  selector: 'app-economy-flip-loop',
  imports: [TPipe, EconomyAmountComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-flip-loop.component.html',
  styleUrls: ['./eco2.scss', './economy-flip-panel.scss'],
})
export class EconomyFlipLoopComponent {
  readonly loop = input.required<EcoLoop>();

  protected readonly h = inject(EconomyHistoryState);
  protected readonly eco = inject(EconomyState);

  protected readonly steps = computed(() => loopSteps(this.loop()));
  protected readonly gain = computed(() => {
    const { amounts } = this.loop();
    return amounts[amounts.length - 1] - amounts[0];
  });
}
