import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent } from '../ui/select.component';
import { UpgradeSearchService } from './upgrade-search.service';

@Component({
  selector: 'app-search-options',
  imports: [TPipe, FormsModule, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './search-options.component.html',
  styleUrl: './search-options.component.scss',
})
export class SearchOptionsComponent {
  protected readonly s = inject(UpgradeSearchService);
  // A pasted trade link: the page runs it and shows the search tab.
  readonly linkSearch = output<void>();
}
