import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { RegexItemPicComponent } from '../stash-search/regex-item-pic.component';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent } from '../ui/select.component';
import { MapInfoService } from './map-info.service';
import { MapsActionsComponent } from './maps-actions.component';
import { MapsFiltersComponent } from './maps-filters.component';
import { MapsMoreFiltersComponent } from './maps-more-filters.component';
import { MapsRegexBoxComponent } from './maps-regex-box.component';
import { MapsState, MarkKind } from './maps.state';

const KINDS: readonly MarkKind[] = ['avoid', 'want'];

// What the search has, ready to copy or open on Trade; the modifiers are changed on the edit screen.
@Component({
  selector: 'app-maps-home',
  imports: [TPipe, IconComponent, SelectComponent, RegexItemPicComponent, MapsActionsComponent, MapsFiltersComponent, MapsMoreFiltersComponent, MapsRegexBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-home.component.html',
  styleUrls: ['./maps-kind.scss', './maps-home.component.scss'],
})
export class MapsHomeComponent {
  protected readonly state = inject(MapsState);
  protected readonly maps = inject(MapInfoService);

  protected readonly sides = computed(() =>
    KINDS.map((kind) => ({
      kind,
      rows: this.state.marked(kind),
      profile: this.state.activeProfile(kind),
      options: this.state.profileNames(kind).map((n) => ({ value: n, label: this.state.profileLabel(n) })),
    })),
  );
}
