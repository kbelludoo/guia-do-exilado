import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import type { SavedTemple } from '../background/models';
import { I18n } from '../i18n/i18n';
import { cleanName, fromCode, packBoard, readBoard, readGoal, toCode, type Layout } from './temple-codec';
import { ALL_EXITS, blockReason, boardAt, capOf, dropTierFour, putRoom, raiseRoom, removeRoom, setExits, start, tile } from './temple-engine';
import { READY_LAYOUTS } from './temple-layouts';
import { TempleNames } from './temple-names.service';
import type { Board, Goal, RoomId, Step } from './temple-types';

export type TempleTab = 'build' | 'run' | 'ready' | 'rules';
export const SAVED_MAX = 30;
const HISTORY_MAX = 60;
const SAVE_MS = 700;

// The config file is plain JSON: one damaged layout must not break the others.
const isSaved = (s: SavedTemple | null): s is SavedTemple => typeof s?.id === 'string' && typeof s.name === 'string' && Array.isArray(s.cells);

interface Snapshot {
  readonly board: Board;
  readonly tier4: boolean;
  readonly goal: Goal;
  readonly steps: readonly Step[] | null;
  readonly step: number;
  readonly openId: string | null;
  readonly doc: number;
}

@Injectable({ providedIn: 'root' })
export class TempleStore {
  private readonly cfg = inject(ConfigService);
  private readonly i18n = inject(I18n);
  private readonly names = inject(TempleNames);

  readonly tab = signal<TempleTab>('build');
  readonly goal = signal<Goal>('full');
  readonly tier4 = signal(true);
  readonly rules = signal(true);
  readonly specialOpen = signal(false);
  readonly board = signal<Board>(start());
  readonly brush = signal<RoomId | null>('path');
  readonly mask = signal(ALL_EXITS);
  readonly selected = signal<number | null>(null);
  readonly steps = signal<readonly Step[] | null>(null);
  readonly step = signal(0);
  // Saved layout being edited: Save writes over it.
  readonly openId = signal<string | null>(null);
  readonly history = signal<readonly Snapshot[]>([]);
  readonly toast = signal('');
  readonly toastUndo = signal<(() => void) | null>(null);

  readonly cap = computed(() => capOf(this.tier4()));
  readonly saved = computed(() => this.cfg.config().temple.saved.filter(isSaved));
  readonly full = computed(() => this.saved().length >= SAVED_MAX);
  readonly openSaved = computed(() => this.saved().find((s) => s.id === this.openId()) ?? null);

  private ready = false;
  // Changes whenever another temple comes on screen, so history knows which one each step belongs to.
  private doc = 0;
  private lastDoc = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      if (!this.cfg.loaded() || this.ready) return;
      untracked(() => this.restore());
      this.ready = true;
    });
    effect(() => {
      const current = { board: this.board(), goal: this.goal(), tier4: this.tier4(), openId: this.openId() };
      if (this.ready) this.saveSoon(current);
    });
  }

  private restore(): void {
    const c = this.cfg.config().temple.current;
    const board = c && readBoard(c.cells);
    if (!c || !board) return;
    this.board.set(board);
    this.goal.set(readGoal(c.goal));
    this.tier4.set(c.tier4 !== false);
    this.openId.set(typeof c.id === 'string' && c.id ? c.id : null);
  }

  private saveSoon(c: { board: Board; goal: Goal; tier4: boolean; openId: string | null }): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const current: SavedTemple = { id: c.openId ?? '', name: '', goal: c.goal, tier4: c.tier4, cells: packBoard(c.board) };
      if (JSON.stringify(this.cfg.config().temple.current) !== JSON.stringify(current)) void this.cfg.update((x) => ({ ...x, temple: { ...x.temple, current } }));
    }, SAVE_MS);
  }

  private remember(): void {
    const now: Snapshot = { board: this.board(), tier4: this.tier4(), goal: this.goal(), steps: this.steps(), step: this.step(), openId: this.openId(), doc: this.doc };
    this.history.update((h) => [...h.slice(1 - HISTORY_MAX), now]);
  }

  private change(board: Board): void {
    if (board === this.board()) return;
    this.remember();
    this.board.set(board);
    this.steps.set(null);
  }

  undo(): void {
    const last = this.history().at(-1);
    if (!last) return;
    this.history.update((h) => h.slice(0, -1));
    this.board.set(last.board);
    this.tier4.set(last.tier4);
    this.goal.set(last.goal);
    this.steps.set(last.steps);
    this.step.set(last.step);
    this.openId.set(last.openId);
    this.doc = last.doc;
    this.selected.set(null);
  }

  clear(): void {
    this.change(start());
    this.doc = ++this.lastDoc;
    this.openId.set(null);
    this.selected.set(null);
  }

  setGoal(goal: Goal): void {
    if (goal === this.goal()) return;
    this.remember();
    this.goal.set(goal);
  }

  pickBrush(id: RoomId | null): void {
    this.brush.set(this.brush() === id ? null : id);
    this.selected.set(null);
  }

  pickCell(i: number): void {
    const b = this.board();
    if (b[i]) {
      this.selected.set(this.selected() === i ? null : i);
      return;
    }
    const id = this.brush();
    if (!id) return;
    const block = blockReason(b, i, id, this.mask(), this.rules());
    if (block) {
      this.flash(this.names.block(block));
      return;
    }
    this.change(putRoom(b, i, tile(id, 1, this.mask()), this.cap()));
    this.selected.set(null);
    // One Architect and one Royal Access per temple: the room leaves the hand once placed.
    if (id === 'architect' || id === 'access') this.brush.set(null);
  }

  remove(i: number): void {
    this.change(removeRoom(this.board(), i, this.cap()));
    if (this.selected() === i) this.selected.set(null);
  }

  raise(i: number): void {
    this.change(raiseRoom(this.board(), i, this.cap()));
  }

  pickExits(mask: number): void {
    const i = this.selected();
    const c = i === null ? null : this.board()[i];
    if (i !== null && c?.id === 'path') {
      if (c.mask !== mask) this.change(setExits(this.board(), i, mask, this.cap()));
    } else this.mask.set(mask);
  }

  toggleTier4(): void {
    this.remember();
    if (this.tier4()) this.board.set(dropTierFour(this.board()));
    this.tier4.update((on) => !on);
  }

  setStep(n: number): void {
    const steps = this.steps();
    if (!steps) return;
    const to = Math.max(0, Math.min(steps.length, n));
    this.step.set(to);
    this.board.set(boardAt(steps, to, this.cap()));
    this.selected.set(null);
  }

  openReady(goal: Goal): void {
    const steps = READY_LAYOUTS[goal];
    this.show({ name: '', goal, tier4: this.tier4(), board: boardAt(steps, steps.length, this.cap()) }, null);
    this.steps.set(steps);
    this.step.set(steps.length);
  }

  openLayout(s: SavedTemple): void {
    const board = readBoard(s.cells);
    if (!board) {
      this.flash(this.i18n.t('temple.paste.bad'));
      return;
    }
    this.show({ name: s.name, goal: readGoal(s.goal), tier4: s.tier4 !== false, board }, s.id);
  }

  private show(l: Layout, id: string | null): void {
    this.remember();
    this.doc = ++this.lastDoc;
    this.board.set(l.board);
    this.goal.set(l.goal);
    this.tier4.set(l.tier4);
    this.openId.set(id);
    this.steps.set(null);
    this.brush.set(null);
    this.selected.set(null);
    this.tab.set('build');
  }

  // false when the list is full or the name is empty.
  save(name: string, asNew: boolean): boolean {
    const clean = cleanName(name);
    if (!clean) return false;
    const over = asNew ? null : this.openSaved();
    if (!over && this.full()) return false;
    const item: SavedTemple = { id: over?.id ?? crypto.randomUUID(), name: clean, goal: this.goal(), tier4: this.tier4(), cells: packBoard(this.board()) };
    this.setSaved((list) => (over ? list.map((s) => (s.id === item.id ? item : s)) : [item, ...list]));
    // Undo goes back in the layout, not to the file it was saved in before.
    this.history.update((h) => h.map((x) => (x.doc === this.doc ? { ...x, openId: item.id } : x)));
    this.openId.set(item.id);
    this.flash(this.i18n.t('temple.save.done'));
    return true;
  }

  deleteSaved(id: string): void {
    const at = this.saved().findIndex((s) => s.id === id);
    if (at < 0) return;
    const item = this.saved()[at];
    this.setSaved((list) => list.filter((s) => s.id !== id));
    const wasOpen = this.openId() === id;
    if (wasOpen) this.openId.set(null);
    const doc = this.doc;
    this.flash(this.i18n.t('temple.mine.deleted'), () => {
      this.setSaved((list) => [...list.slice(0, at), item, ...list.slice(at)]);
      if (wasOpen && this.doc === doc && this.openId() === null) this.openId.set(id);
    });
  }

  private setSaved(edit: (list: readonly SavedTemple[]) => SavedTemple[]): void {
    void this.cfg.update((c) => ({ ...c, temple: { ...c.temple, saved: edit(c.temple.saved.filter(isSaved)) } }));
  }

  // false when the text is not a temple layout.
  paste(text: string): boolean {
    const l = fromCode(text);
    if (!l) return false;
    this.show(l, null);
    return true;
  }

  copyCurrent(): Promise<void> {
    return this.copy({ name: this.openSaved()?.name ?? '', goal: this.goal(), tier4: this.tier4(), board: this.board() });
  }

  async copySaved(s: SavedTemple): Promise<void> {
    const board = readBoard(s.cells);
    if (board) await this.copy({ name: s.name, goal: readGoal(s.goal), tier4: s.tier4 !== false, board });
  }

  private async copy(l: Layout): Promise<void> {
    const ok = await bridge.clipboard.write(toCode(l)).then(
      (r) => r !== false,
      () => false,
    );
    this.flash(this.i18n.t(ok ? 'temple.copy.done' : 'temple.copy.fail'));
  }

  runToastUndo(): void {
    const undo = this.toastUndo();
    this.closeToast();
    undo?.();
  }

  flash(text: string, undo: (() => void) | null = null): void {
    this.toast.set(text);
    this.toastUndo.set(undo);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.closeToast(), undo ? 6000 : 3200);
  }

  private closeToast(): void {
    this.toast.set('');
    this.toastUndo.set(null);
  }
}
