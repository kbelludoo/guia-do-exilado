import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, input } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { isTall } from '../ui/item-picture';
import { ItemArtService } from './item-art.service';
import { ItemInfoState } from './item-info.state';

// Medal with the item's picture; the lines beside it come inside the tag.
@Component({
  selector: 'app-item-head',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-head.component.html',
  styleUrl: './item-head.component.scss',
})
export class ItemHeadComponent {
  private art = inject(ItemArtService);
  private state = inject(ItemInfoState);
  readonly plate = input('');
  readonly kicker = input('');

  protected readonly image = computed(() => {
    const it = this.state.item();
    return it ? this.art.image(it, this.state.mapInfo()?.tier) : '';
  });
  // Both start over with each picture.
  protected readonly tall = linkedSignal({ source: this.image, computation: () => false });
  protected readonly broken = linkedSignal({ source: this.image, computation: () => false });
  // Gem pictures are square paintings: they fill the circle.
  protected readonly isGem = computed(() => this.state.item()?.rarity === 'Gem');
  protected readonly isTall = isTall;
}
