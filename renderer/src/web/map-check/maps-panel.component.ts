import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { RegexItemPicComponent } from '../stash-search/regex-item-pic.component';
import { IconComponent } from '../ui/icon.component';
import { MapInfoService } from './map-info.service';
import { MapsActionsComponent } from './maps-actions.component';
import { MapsFiltersComponent } from './maps-filters.component';
import { MapsMoreFiltersComponent } from './maps-more-filters.component';
import { MapsProfileRowComponent } from './maps-profile-row.component';
import { MapsRegexBoxComponent } from './maps-regex-box.component';
import { MapsState } from './maps.state';

// "Your search" beside the modifier list, with the same look as the other Regex builders.
@Component({
  selector: 'app-maps-panel',
  imports: [TPipe, IconComponent, RegexItemPicComponent, MapsActionsComponent, MapsFiltersComponent, MapsMoreFiltersComponent, MapsProfileRowComponent, MapsRegexBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-panel.component.html',
  styleUrls: ['../stash-search/regex-search-panel.component.scss', './maps-panel.component.scss'],
})
export class MapsPanelComponent {
  protected readonly state = inject(MapsState);
  protected readonly maps = inject(MapInfoService);
  private readonly i18n = inject(I18n);

  // The names sit at the end of the scrolling area; the count stays in view next to Copy.
  protected readonly leftOut = computed(() => this.state.search().noToken.length + this.state.search().cut.length);

  // The marks live in the profiles, so clearing them asks first.
  protected clear(): void {
    const names = { avoid: this.state.profileLabel(this.state.activeProfile('avoid')), want: this.state.activeProfile('want') };
    if (confirm(this.i18n.t('mp.clearConfirm', names))) this.maps.clearMarks();
  }
}
