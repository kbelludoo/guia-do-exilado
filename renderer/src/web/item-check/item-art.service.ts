import { Injectable, inject } from '@angular/core';
import type { ParsedItem } from '../../parser/item-parser';
import { IconsService } from '../background/icons.service';
import { FollowGemData } from '../builds/follow/card/follow-gem-data';
import { FollowArtService } from '../builds/follow/follow-art.service';

// Picture of a copied item, only from files inside the app ('' when there is none).
@Injectable({ providedIn: 'root' })
export class ItemArtService {
  private icons = inject(IconsService);
  private art = inject(FollowArtService);
  private gems = inject(FollowGemData);

  load(): void {
    void this.icons.load();
    this.art.load();
    this.gems.load();
  }

  image(it: ParsedItem, waystoneTier?: number): string {
    if (waystoneTier) return this.icons.get(`Waystone (Tier ${waystoneTier})`);
    if (it.rarity === 'Gem') return this.gems.icon(it.name);
    return this.named(it.name, it.base, it.rarity);
  }

  named(name: string, base: string, rarity?: string): string {
    return this.art.itemIcon({ name, base, rarity }) || this.icons.get(base || name);
  }

  kind(origin: string): string {
    return this.icons.get(origin);
  }
}
