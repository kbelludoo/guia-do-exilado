import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { MEDALLIONS } from './temple-art';
import { ENTRANCE, canRaise, coord, exitsFor, maxTier, minTier, partners, raisers, tierBonuses } from './temple-engine';
import { TempleExitsComponent } from './temple-exits.component';
import { ROMAN, TempleNames } from './temple-names.service';
import { TempleRoomIconComponent } from './temple-room-icon.component';
import { BUILD_ROOMS, EVOLVED_ROOMS, type Cell, type RoomId, type StatId } from './temple-types';

const NOTES: ReadonlySet<RoomId> = new Set(['spymaster', 'synth', 'garrison', 'alchemy', 'armoury', 'thaumaturge', 'corruption', 'smithy', 'golem', 'legion', 'vault', 'generator', 'sacrifice']);
// How many neighbours a room needs to reach tier III.
export const NEEDED: Readonly<Partial<Record<RoomId, Partial<Record<RoomId, string>>>>> = {
  commander: { garrison: '2–3', transcendent: '2–3' },
  alchemy: { thaumaturge: '2' },
  golem: { generator: '2' },
};
export const statKeys = (id: RoomId): StatId[] => Object.keys(tierBonuses(id).at(-1) ?? {}) as StatId[];

@Component({
  selector: 'app-temple-info',
  imports: [TPipe, IconComponent, TempleExitsComponent, TempleRoomIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './temple-info.component.html',
  styleUrls: ['./temple-shared.scss', './temple-info.component.scss'],
})
export class TempleInfoComponent {
  protected readonly names = inject(TempleNames);
  readonly room = input.required<RoomId>();
  // null = a room from the list, not one in the temple.
  readonly cell = input<Cell | null>(null);
  readonly at = input<number | null>(null);
  readonly mask = input(15);
  readonly cap = input(4);
  // Copying the real temple: the tier is picked by hand instead of raised with a medallion.
  readonly free = input(false);
  readonly exits = output<number>();
  readonly raise = output<void>();
  readonly tier = output<number>();
  readonly removed = output<void>();

  protected readonly roman = ROMAN;
  protected readonly raiseArt = MEDALLIONS.upgrade.art;
  protected readonly hasTiers = computed(() => maxTier(this.room()) > 1);
  protected readonly tiers = computed(() => tierBonuses(this.room()));
  protected readonly stats = computed(() => statKeys(this.room()));
  protected readonly links = computed<RoomId[]>(() => {
    const id = this.room();
    if (id === 'path' || !(([...BUILD_ROOMS, ...EVOLVED_ROOMS] as RoomId[]).includes(id))) return [];
    return [...partners(id), 'path'];
  });
  protected readonly raisedBy = computed(() => raisers(this.room()).map((id) => ({ id, n: NEEDED[this.room()]?.[id] ?? '' })));
  protected readonly note = computed(() => (NOTES.has(this.room()) ? `temple.x.${this.room()}` : ''));
  protected readonly exitOptions = computed(() => [...exitsFor(this.at())].reverse());
  protected readonly raisable = computed(() => {
    const c = this.cell();
    return !!c && !this.free() && canRaise(c, this.cap());
  });
  protected readonly removable = computed(() => !!this.cell() && this.at() !== ENTRANCE);
  protected readonly tierChoices = computed(() => {
    const id = this.room();
    if (!this.free() || !this.cell() || !this.hasTiers()) return [];
    return [1, 2, 3, 4].filter((t) => t >= minTier(id) && t <= Math.min(this.cap(), maxTier(id)));
  });
  protected readonly sub = computed(() => {
    const c = this.cell();
    const at = this.at();
    const first = this.names.tier(this.room(), c?.t ?? minTier(this.room()));
    return [first, at === null ? '' : coord(at)].filter(Boolean).join(' · ');
  });
}
