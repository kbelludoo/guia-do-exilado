import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import type { SavedTemple } from '../background/models';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { GOAL_ART } from './temple-art';
import { TempleBoardComponent } from './temple-board.component';
import { readBoard } from './temple-codec';
import { boardAt, countRooms, start, totalsOf } from './temple-engine';
import { READY_LAYOUTS } from './temple-layouts';
import { TempleNames } from './temple-names.service';
import { GOALS, type Board, type Goal, type StatId } from './temple-types';
import { TempleStore } from './temple.store';

const BOARDS = Object.fromEntries(GOALS.map((g) => [g, boardAt(READY_LAYOUTS[g], READY_LAYOUTS[g].length)])) as Readonly<Record<Goal, Board>>;
const TOP_STATS: readonly StatId[] = ['rarity', 'packs', 'rare'];

@Component({
  selector: 'app-temple-ready',
  imports: [TPipe, IconComponent, TempleBoardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './temple-ready.component.html',
  styleUrls: ['./temple-shared.scss', './temple-ready.component.scss'],
})
export class TempleReadyComponent {
  protected readonly store = inject(TempleStore);
  private readonly names = inject(TempleNames);
  private readonly i18n = inject(I18n);
  readonly paste = output<void>();
  protected readonly art = GOAL_ART;

  protected readonly cards = computed(() =>
    GOALS.map((goal) => {
      const board = BOARDS[goal];
      const totals = totalsOf(board, true);
      const count = (t: number) => board.filter((c) => c?.id === 'smithy' && c.t >= t).length;
      const bonus = (id: StatId) => ({ label: this.names.stat(id), value: `+${(totals[id] ?? 0).toLocaleString(this.i18n.locale())}%` });
      const rows =
        goal === 'rush'
          ? [{ label: this.i18n.t('temple.ready.tiles'), value: String(board.filter(Boolean).length) }]
          : goal === 'smith'
            ? [{ label: this.i18n.t('temple.goal.smith'), value: String(count(1)) }, { label: this.i18n.t('temple.ready.tier3'), value: String(count(3)) }, bonus('chestRarity')]
            : [{ label: this.i18n.t('temple.rooms'), value: String(countRooms(board)) }, ...TOP_STATS.map(bonus)];
      return { goal, board, rows };
    }),
  );

  protected readonly saved = computed(() => this.store.saved().map((s) => ({ s, board: readBoard(s.cells) ?? start() })));

  protected name(s: SavedTemple): string {
    return s.name || this.i18n.t('nav.vaalTemple');
  }
}
