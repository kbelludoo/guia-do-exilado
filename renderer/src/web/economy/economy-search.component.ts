import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { EconomySearchBoxComponent } from './economy-search-box.component';
import { EconomyState } from './economy.state';

@Component({
  selector: 'app-economy-search',
  host: { style: 'display: contents' },
  imports: [EconomySearchBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-search.component.html',
})
export class EconomySearchComponent {
  protected readonly state = inject(EconomyState);

  protected async onFilter(v: string): Promise<void> {
    const wasSearching = this.state.searching();
    this.state.filter.set(v);
    if (wasSearching && !this.state.searching()) this.state.refreshed.set('');
    await this.state.loadAllForSearch();
  }
}
