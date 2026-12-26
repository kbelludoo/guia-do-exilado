import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { MOD_KIND_ITEM, numberParts, tierTone } from '../ui/mod-row';
import { ItemArtService } from './item-art.service';
import { ItemInfoState } from './item-info.state';
import { tierCountKey } from './mod-tiers';

// Tier and roll bar per modifier on the item card (CapsLock).
@Component({
  selector: 'app-item-tiers',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-tiers.component.html',
  styleUrl: './item-tiers.component.scss',
})
export class ItemTiersComponent {
  private art = inject(ItemArtService);
  protected readonly view = inject(ItemInfoState).tierView;
  protected readonly numberParts = numberParts;
  protected readonly tierTone = tierTone;

  protected kindIcon(kind: string): string {
    return MOD_KIND_ITEM[kind] ? this.art.kind(MOD_KIND_ITEM[kind]) : '';
  }

  protected ofKey(tiers: number | null): string {
    return tierCountKey('tiers.of', tiers);
  }

  protected pct(roll: number): number {
    return Math.round(roll * 100);
  }
}
