import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { bridge } from '../../background/bridge';
import { TPipe } from '../../i18n/i18n';
import { GamePipe } from '../game-text.service';
import { ItemTitleComponent } from '../header/item-title.component';
import { PriceCheckState } from '../price-check.state';
import { PriceService } from './price.service';

@Component({
  selector: 'app-exchange-header',
  imports: [TPipe, GamePipe, ItemTitleComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './exchange-header.component.html',
  styleUrl: './exchange-header.component.scss',
})
export class ExchangeHeaderComponent {
  protected state = inject(PriceCheckState);
  protected svc = inject(PriceService);

  protected openNinja(url: string): void {
    void bridge.files.openExternal(url);
  }

  // 7-day sparkline in a 60x18 box.
  protected spark(data: number[] | undefined): string {
    if (!data || data.length < 2) return '';
    const min = Math.min(...data);
    const max = Math.max(...data);
    const span = max - min || 1;
    return data.map((v, i) => `${((i / (data.length - 1)) * 60).toFixed(1)},${(16 - ((v - min) / span) * 14).toFixed(1)}`).join(' ');
  }
}
