import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import type { MapModType } from './map-mods-pt';
import { MapInfoService } from './map-info.service';
import { MapsPanelComponent } from './maps-panel.component';
import { MapRow, MapsState } from './maps.state';

const GROUPS: readonly { id: MapModType; icon: string }[] = [
  { id: 'props', icon: 'star' },
  { id: 'player', icon: 'user' },
  { id: 'area', icon: 'map' },
  { id: 'monsters', icon: 'skull' },
  { id: 'bosses', icon: 'skull' },
  { id: 'abyss', icon: 'diamond' },
];
// From this many rows a group may split between columns, so none stays empty.
const LONG_GROUP = 10;

@Component({
  selector: 'app-maps-editor',
  imports: [TPipe, IconComponent, MapsPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-editor.component.html',
  styleUrls: ['../stash-search/regex-create.scss', '../stash-search/regex-picks.scss', './maps-editor.component.scss'],
})
export class MapsEditorComponent {
  protected readonly state = inject(MapsState);
  protected readonly maps = inject(MapInfoService);
  private readonly i18n = inject(I18n);

  protected readonly query = signal('');
  protected readonly onlyMarked = signal(false);
  protected readonly showLegacy = signal(false);

  private readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.state.rows().filter(
      (r) =>
        (this.showLegacy() || !r.legacy) &&
        (!this.onlyMarked() || (r.mark && !r.cardOnly)) &&
        (!q || r.label.toLowerCase().includes(q) || r.example.toLowerCase().includes(q)),
    );
  });

  protected readonly groups = computed(() =>
    GROUPS.map((g) => {
      const rows = this.shown().filter((r) => r.type === g.id);
      // The properties keep the order of the game.
      if (g.id !== 'props') rows.sort((a, b) => a.label.localeCompare(b.label, this.i18n.locale()));
      return { ...g, rows, long: rows.length >= LONG_GROUP };
    }).filter((g) => g.rows.length),
  );

  // A property cannot be avoided, and what only the card uses cannot be searched for.
  protected cycle(r: MapRow): void {
    const next = r.prop ? (r.mark ? '' : 'want') : r.cardOnly ? (r.mark ? '' : 'avoid') : r.mark === '' ? 'want' : r.mark === 'want' ? 'avoid' : '';
    this.maps.setMark(r.id, next);
  }
}
