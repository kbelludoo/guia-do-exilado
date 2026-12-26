import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { MapInfo } from '../../parser/map-parser';
import { TPipe } from '../i18n/i18n';
import { MapInfoService } from '../map-check/map-info.service';
import { ItemInfoState } from './item-info.state';
import { modLabel } from './item-text';

@Component({
  selector: 'app-item-map-mods',
  host: { style: 'display: contents' },
  imports: [NgTemplateOutlet, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-map-mods.component.html',
  styleUrl: './item-map-mods.component.scss',
})
export class ItemMapModsComponent {
  private maps = inject(MapInfoService);
  protected readonly state = inject(ItemInfoState);
  @Input({ required: true }) mp!: MapInfo;

  protected readonly modLabel = modLabel;

  protected stars(n: number): string {
    return '★'.repeat(Math.max(0, Math.min(3, n)));
  }

  // A property is judged by its minimum, so it cannot be avoided.
  protected avoid(id: string): void {
    if (!id.startsWith('p-')) this.maps.setMark(id, 'avoid');
  }
}
