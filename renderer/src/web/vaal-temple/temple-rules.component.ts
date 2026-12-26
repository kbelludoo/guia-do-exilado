import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { partners, raisers, tierBonuses } from './temple-engine';
import { NEEDED, statKeys } from './temple-info.component';
import { TempleNames } from './temple-names.service';
import { TempleRoomIconComponent } from './temple-room-icon.component';
import { BUILD_ROOMS, EVOLVED_ROOMS, type RoomId } from './temple-types';

interface Example {
  readonly rooms: readonly RoomId[];
  readonly ok: boolean;
}
const RULES: readonly { readonly key: string; readonly examples: readonly Example[] }[] = [
  { key: 'chain', examples: [{ rooms: ['smithy', 'golem', 'smithy'], ok: true }, { rooms: ['smithy', 'golem', 'smithy', 'golem'], ok: false }] },
  { key: 'pair', examples: [{ rooms: ['alchemy', 'armoury'], ok: true }, { rooms: ['alchemy', 'armoury', 'alchemy'], ok: false }] },
  { key: 'change', examples: [{ rooms: ['garrison', 'spymaster'], ok: true }, { rooms: ['commander', 'garrison', 'spymaster'], ok: false }] },
];
const ONLY_PATH: readonly RoomId[] = ['vault', 'generator'];

@Component({
  selector: 'app-temple-rules',
  imports: [TPipe, IconComponent, TempleRoomIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './temple-rules.component.html',
  styleUrls: ['./temple-shared.scss', './temple-rules.component.scss'],
})
export class TempleRulesComponent {
  protected readonly names = inject(TempleNames);
  protected readonly rules = RULES;
  protected readonly rows = [...BUILD_ROOMS.slice(1), ...EVOLVED_ROOMS].map((id) => ({
    id,
    stats: statKeys(id).map((s) => ({ s, text: `${tierBonuses(id).map((t) => t[s] ?? '–').join(' / ')}%` })),
    links: [...partners(id), ...(ONLY_PATH.includes(id) ? (['path'] as RoomId[]) : [])],
    raises: raisers(id).map((r) => ({ id: r, n: NEEDED[id]?.[r] ?? '' })),
    special: id === 'sacrifice' || id === 'spymaster' ? `temple.table.${id}` : '',
  }));

  protected spoken(rooms: readonly RoomId[]): string {
    return rooms.map((r) => this.names.room(r)).join(', ');
  }
}
