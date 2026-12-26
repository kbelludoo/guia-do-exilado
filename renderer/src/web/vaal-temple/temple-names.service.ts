import { Injectable, inject } from '@angular/core';
import { DataService } from '../background/data.service';
import { I18n } from '../i18n/i18n';
import { TIER_NAMES } from './temple-tier-names';
import { maxTier } from './temple-engine';
import type { Block, Cell, RoomId, StatId } from './temple-types';

export const ROMAN = ['', 'I', 'II', 'III', 'IV'] as const;

@Injectable({ providedIn: 'root' })
export class TempleNames {
  private readonly i18n = inject(I18n);
  private readonly data = inject(DataService);

  room(id: RoomId): string {
    return this.data.term(`temple.${id}`);
  }

  cell(c: Cell): string {
    return maxTier(c.id) > 1 ? `${this.room(c.id)} ${ROMAN[c.t]}` : this.room(c.id);
  }

  tier(id: RoomId, t: number): string {
    return TIER_NAMES[id]?.[t - 1]?.[this.data.namesMode() === 'pt' ? 1 : 0] ?? '';
  }

  stat(id: StatId): string {
    return this.i18n.t(`temple.stat.${id}`);
  }

  block(b: Block): string {
    const list = (b.list ?? []).map((id) => this.room(id)).join(this.i18n.t('temple.or'));
    return this.i18n.t(`temple.no.${b.code}`, { a: b.a ? this.room(b.a) : '', b: b.b ? this.room(b.b) : '', list });
  }

  exits(mask: number): string {
    const sides = [
      [1, 'ne'],
      [2, 'se'],
      [4, 'sw'],
      [8, 'nw'],
    ] as const;
    return sides
      .filter(([bit]) => mask & bit)
      .map(([, key]) => this.i18n.t(`temple.exits.${key}`))
      .join('; ');
  }
}
