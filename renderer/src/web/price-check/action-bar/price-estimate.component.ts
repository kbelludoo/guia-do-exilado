import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../../i18n/i18n';
import { PriceCheckState } from '../price-check.state';
import { estimatePrice } from '../trade/price-estimate';
import { PriceService } from '../trade/price.service';

@Component({
  selector: 'app-price-estimate',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './price-estimate.component.html',
  styleUrl: './price-estimate.component.scss',
})
export class PriceEstimateComponent {
  private state = inject(PriceCheckState);
  protected svc = inject(PriceService);

  private readonly isSearch = computed(() => this.state.plan()?.mode === 'search');
  protected readonly estimate = computed(() => (this.isSearch() ? estimatePrice(this.svc.listings(), this.svc.total()) : null));
  // The box shows "loading" while the search runs, so the window does not grow when the price arrives.
  protected readonly loading = computed(() => this.isSearch() && this.svc.busy() && !this.estimate());
}
