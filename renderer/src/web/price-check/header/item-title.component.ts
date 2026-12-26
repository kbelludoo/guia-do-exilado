import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IconsService } from '../../background/icons.service';
import { FollowGemData } from '../../builds/follow/card/follow-gem-data';
import { FollowArtService } from '../../builds/follow/follow-art.service';
import { GamePipe } from '../game-text.service';
import { PriceCheckState } from '../price-check.state';

// Picture, name and base of the item; what comes inside the tag sits beside the picture.
@Component({
  selector: 'app-item-title',
  imports: [GamePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-title.component.html',
  styleUrl: './item-title.component.scss',
})
export class ItemTitleComponent {
  protected state = inject(PriceCheckState);
  private icons = inject(IconsService);
  private art = inject(FollowArtService);
  private gems = inject(FollowGemData);

  protected readonly LONG_NAME = 24;
  // Address that failed to load: the drawn shape takes its place.
  protected readonly broken = signal('');

  protected readonly image = computed(() => {
    const p = this.state.plan();
    if (!p) return '';
    if (p.bulk) return this.icons.get(p.bulk.text) || p.bulk.image;
    if (p.gem) return this.gems.icon(p.gem);
    if (p.isWaystone) return this.icons.get(p.title);
    const base = p.unique?.type ?? p.baseType ?? '';
    return this.art.itemIcon({ name: p.unique?.name ?? p.title, base, rarity: p.rarity }) || this.icons.get(base || p.title);
  });
}
