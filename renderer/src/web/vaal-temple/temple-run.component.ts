import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { MEDALLIONS } from './temple-art';
import { TempleBoardComponent } from './temple-board.component';
import { TempleBonusesComponent } from './temple-bonuses.component';
import { TempleChecksComponent } from './temple-checks.component';
import { ALL_EXITS, HAND_MAX, MEDALLION_MAX, certainLosses, coord, medallionRooms, paths, reachable, routeTiles } from './temple-engine';
import { TempleExitsComponent } from './temple-exits.component';
import { TempleGoalsComponent } from './temple-goals.component';
import { TempleInfoComponent } from './temple-info.component';
import { TempleNames } from './temple-names.service';
import { TemplePaletteComponent } from './temple-palette.component';
import { TempleRoomIconComponent } from './temple-room-icon.component';
import { TempleRunStore } from './temple-run.store';
import { TempleSwitchComponent } from './temple-switch.component';
import type { InventoryItem, MedallionId, RoomId } from './temple-types';

const MEDALLION_IDS: readonly MedallionId[] = ['lock', 'upgrade', 'reroll', 'add'];
const kindOf = (item: InventoryItem): MedallionId => (item.startsWith('add:') ? 'add' : (item as MedallionId));

@Component({
  selector: 'app-temple-run',
  imports: [
    TPipe,
    IconComponent,
    TempleBoardComponent,
    TempleBonusesComponent,
    TempleChecksComponent,
    TempleExitsComponent,
    TempleGoalsComponent,
    TempleInfoComponent,
    TemplePaletteComponent,
    TempleRoomIconComponent,
    TempleSwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './temple-run.component.html',
  styleUrls: ['./temple-shared.scss', './temple-layout.scss', './temple-run.component.scss'],
})
export class TempleRunComponent {
  protected readonly run = inject(TempleRunStore);
  protected readonly names = inject(TempleNames);

  protected readonly medallions = MEDALLIONS;
  protected readonly medallionIds = MEDALLION_IDS;
  protected readonly medallionRooms = medallionRooms;
  protected readonly handMax = HAND_MAX;
  protected readonly medallionMax = MEDALLION_MAX;
  protected readonly exitOptions = [...paths].reverse();
  // Path cards ask for the exits, and Uromoti for its room.
  protected readonly asking = signal<'path' | 'add' | null>(null);

  protected readonly cell = computed(() => {
    const i = this.run.selected();
    return i === null ? null : this.run.board()[i];
  });
  protected readonly room = computed(() => this.cell()?.id ?? this.run.brush());
  protected readonly counts = computed(() => {
    const n = new Map<RoomId, number>();
    for (const c of this.run.hand()) n.set(c.id, (n.get(c.id) ?? 0) + 1);
    return n;
  });
  protected readonly bag = computed(() => this.run.inventory().map((item) => ({ kind: kindOf(item), room: item.startsWith('add:') ? (item.slice(4) as RoomId) : null })));
  protected readonly marks = computed(() => new Map((this.run.plan()?.moves ?? []).map((m, n) => [m.i, n + 1])));
  protected readonly route = computed<ReadonlySet<number>>(() => (this.run.goal() === 'rush' && (this.run.phase() === 'cards' || this.run.phase() === 'plan') ? routeTiles(this.run.shown()) : new Set<number>()));
  protected readonly moves = computed(() => {
    const p = this.run.plan();
    return (p?.moves ?? []).map((m) => ({ card: p!.cards[m.index], at: coord(m.i), fromMedallion: !!p!.cards[m.index].source }));
  });
  protected readonly uses = computed(() => {
    const p = this.run.plan();
    if (!p) return [];
    return p.spend.flatMap((s) => {
      const kind = kindOf(this.run.inventory()[s.n]);
      const c = p.board[s.i];
      return c && (kind === 'lock' || kind === 'upgrade') ? [{ kind, room: this.names.room(c.id), at: coord(s.i) }] : [];
    });
  });
  protected readonly skipped = computed(() => {
    const p = this.run.plan();
    return p && !p.reroll ? p.skipped.map((n) => this.names.room(this.run.hand()[n].id)).join(', ') : '';
  });
  protected readonly hasVault = computed(() => {
    const p = this.run.plan();
    return !!p && [...reachable(p.board)].some((i) => p.board[i]?.id === 'vault');
  });
  protected readonly hasSpecialLoss = computed(() => this.run.phase() === 'after' && certainLosses(this.run.board()).length > 0);

  protected addCard(id: RoomId): void {
    if (id === 'path') this.asking.set(this.asking() === 'path' ? null : 'path');
    else this.run.addCard(id);
  }

  protected addPath(mask: number): void {
    this.run.addCard('path', mask);
    this.asking.set(null);
  }

  protected addMedallion(kind: MedallionId): void {
    if (kind === 'add') this.asking.set(this.asking() === 'add' ? null : 'add');
    else this.run.addMedallion(kind);
  }

  protected addRoomMedallion(id: RoomId): void {
    this.run.addMedallion(`add:${id}`);
    this.asking.set(null);
  }

  protected finishEdit(): void {
    this.run.endEdit();
    this.run.mask.set(ALL_EXITS);
  }
}
