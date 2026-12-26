import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { ConfigService } from '../background/config.service';
import type { TempleRun } from '../background/models';
import { I18n } from '../i18n/i18n';
import type { EnginePlan } from './engine/engine.mjs';
import { packBoard, packCard, readBoard, readGoal, readHand, readInventory } from './temple-codec';
import { ALL_EXITS, ENTRANCE, HAND_MAX, MEDALLION_MAX, afterRun, blockReason, capOf, certainLosses, dropTierFour, planTurn, putRoom, removeRoom, setExits, setTier, spentInventory, start, tile } from './temple-engine';
import { TempleStore } from './temple.store';
import type { Board, Cell, Goal, InventoryItem, RoomId } from './temple-types';

export type RunPhase = 'edit' | 'cards' | 'plan' | 'after';
const SAVE_MS = 700;

// The player's own temple, round by round.
@Injectable({ providedIn: 'root' })
export class TempleRunStore {
  private readonly cfg = inject(ConfigService);
  private readonly ui = inject(TempleStore);
  private readonly i18n = inject(I18n);

  readonly board = signal<Board>(start());
  readonly hand = signal<readonly Cell[]>([]);
  readonly inventory = signal<readonly InventoryItem[]>([]);
  readonly turn = signal(1);
  readonly phase = signal<RunPhase>('edit');
  readonly plan = signal<EnginePlan | null>(null);
  readonly solving = signal(false);
  readonly lost = signal<ReadonlySet<number>>(new Set());
  readonly goal = signal<Goal>('full');
  readonly tier4 = signal(true);
  readonly cap = computed(() => capOf(this.tier4()));

  readonly brush = signal<RoomId | null>('path');
  readonly mask = signal(ALL_EXITS);
  readonly selected = signal<number | null>(null);
  readonly specialOpen = signal(false);

  readonly shown = computed(() => this.plan()?.board ?? this.board());
  readonly needsBoss = computed(() => this.goal() === 'rush' && !this.board().some((c) => c?.id === 'architect' || c?.id === 'access'));

  private ready = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      if (!this.cfg.loaded() || this.ready) return;
      untracked(() => this.restore());
      this.ready = true;
    });
    effect(() => {
      const run: TempleRun = {
        goal: this.goal(),
        tier4: this.tier4(),
        cells: packBoard(this.board()),
        hand: this.hand().map(packCard),
        inventory: [...this.inventory()],
        turn: this.turn(),
        after: this.phase() === 'after',
        lost: [...this.lost()],
      };
      if (this.ready) this.saveSoon(run);
    });
  }

  private restore(): void {
    const r = this.cfg.config().temple.run;
    const board = r && readBoard(r.cells);
    if (!r || !board) return;
    this.goal.set(readGoal(r.goal));
    this.tier4.set(r.tier4 !== false);
    this.board.set(board);
    this.hand.set(readHand(r.hand));
    this.inventory.set(readInventory(r.inventory));
    this.turn.set(Number.isSafeInteger(r.turn) && r.turn > 0 ? r.turn : 1);
    if (r.after === true) {
      this.phase.set('after');
      this.lost.set(new Set(Array.isArray(r.lost) ? r.lost.filter((i) => i !== ENTRANCE && !!board[i]) : certainLosses(board)));
    } else if (board.filter(Boolean).length > 1) this.phase.set('cards');
  }

  private saveSoon(run: TempleRun): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (JSON.stringify(this.cfg.config().temple.run) !== JSON.stringify(run)) void this.cfg.update((x) => ({ ...x, temple: { ...x.temple, run } }));
    }, SAVE_MS);
  }

  setGoal(goal: Goal): void {
    this.goal.set(goal);
    if (this.phase() === 'plan') this.solve();
  }

  toggleTier4(): void {
    if (this.tier4()) this.board.update(dropTierFour);
    this.tier4.update((on) => !on);
    if (this.phase() === 'plan') this.solve();
  }

  // --- Edit rooms: free placement, since the temple in the game is what it is.
  startEdit(): void {
    this.plan.set(null);
    this.phase.set('edit');
  }

  endEdit(): void {
    this.selected.set(null);
    this.phase.set('cards');
  }

  pickBrush(id: RoomId | null): void {
    this.brush.set(this.brush() === id ? null : id);
    this.selected.set(null);
  }

  pickCell(i: number): void {
    if (this.phase() === 'after') {
      this.toggleLost(i);
      return;
    }
    if (this.phase() !== 'edit') return;
    if (this.board()[i]) {
      this.selected.set(this.selected() === i ? null : i);
      return;
    }
    const id = this.brush();
    if (!id) return;
    if (blockReason(this.board(), i, id, this.mask(), false)) {
      // The Architect moves after dying: clicking a new tile moves the room.
      this.board.update((b) => b.map((c) => (c?.id === id ? null : c)));
    }
    this.board.update((b) => putRoom(b, i, tile(id, 1, this.mask()), this.cap()));
  }

  remove(i: number): void {
    if (this.phase() !== 'edit') return;
    this.board.update((b) => removeRoom(b, i, this.cap()));
    if (this.selected() === i) this.selected.set(null);
  }

  setTier(i: number, t: number): void {
    this.board.update((b) => setTier(b, i, t, this.cap()));
  }

  pickExits(mask: number): void {
    const i = this.selected();
    if (i !== null && this.board()[i]?.id === 'path') this.board.update((b) => setExits(b, i, mask, this.cap()));
    else this.mask.set(mask);
  }

  restart(): void {
    const before = { board: this.board(), hand: this.hand(), inventory: this.inventory(), turn: this.turn() };
    this.ui.flash(this.i18n.t('temple.run.restarted'), () => {
      this.board.set(before.board);
      this.hand.set(before.hand);
      this.inventory.set(before.inventory);
      this.turn.set(before.turn);
      this.startEdit();
    });
    this.board.set(start());
    this.hand.set([]);
    this.inventory.set([]);
    this.turn.set(1);
    this.lost.set(new Set());
    this.selected.set(null);
    this.startEdit();
  }

  // --- Cards and medallions.
  addCard(id: RoomId, mask = ALL_EXITS): void {
    if (this.hand().length < HAND_MAX) this.hand.update((h) => [...h, tile(id, 1, mask)]);
  }

  dropCard(n: number): void {
    this.hand.update((h) => h.filter((_, i) => i !== n));
  }

  addMedallion(item: InventoryItem): void {
    if (this.inventory().length < MEDALLION_MAX) this.inventory.update((v) => [...v, item]);
  }

  dropMedallion(n: number): void {
    this.inventory.update((v) => v.filter((_, i) => i !== n));
  }

  solve(): void {
    if (this.solving()) return;
    this.solving.set(true);
    // Up to a third of a second of work: let "Working it out" show first.
    setTimeout(() => {
      try {
        if (this.phase() !== 'cards' && this.phase() !== 'plan') return;
        this.plan.set(planTurn(this.board(), this.hand(), this.inventory(), this.goal(), this.tier4()));
        this.phase.set('plan');
      } finally {
        this.solving.set(false);
      }
    }, 30);
  }

  backToCards(): void {
    this.plan.set(null);
    this.phase.set('cards');
  }

  placed(): void {
    const plan = this.plan();
    if (!plan) return;
    this.inventory.update((v) => spentInventory(v, plan));
    this.board.set(plan.board);
    this.hand.set([]);
    this.plan.set(null);
    // After a reroll the same round goes on with the new cards.
    if (plan.reroll) this.phase.set('cards');
    else this.startAfter();
  }

  private startAfter(): void {
    this.lost.set(new Set(certainLosses(this.board())));
    this.phase.set('after');
  }

  private toggleLost(i: number): void {
    if (!this.board()[i] || i === ENTRANCE) return;
    const next = new Set(this.lost());
    if (!next.delete(i)) next.add(i);
    this.lost.set(next);
  }

  nextTurn(): void {
    this.board.set(afterRun(this.board(), this.lost(), this.cap()));
    this.lost.set(new Set());
    this.turn.update((t) => t + 1);
    this.phase.set('cards');
  }
}
