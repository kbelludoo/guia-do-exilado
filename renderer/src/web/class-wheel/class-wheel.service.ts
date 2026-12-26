import { Injectable, computed, signal } from '@angular/core';
import { buildEntries, eliminate, parseClasses, withoutEliminated, type ClassData, type WheelEntry, type WheelMode } from './class-wheel';

// Kept while the app is open, so leaving the tab mid-stream does not reset the eliminated slices.
@Injectable({ providedIn: 'root' })
export class ClassWheelService {
  readonly classes = signal<ClassData[]>([]);
  readonly failed = signal(false);
  readonly mode = signal<WheelMode>('class');
  readonly eliminateMode = signal(false);
  readonly eliminated = signal<ReadonlySet<string>>(new Set());
  readonly rotation = signal(0);
  readonly result = signal<WheelEntry | null>(null);
  // Winner of the spin in progress, kept here so leaving the tab mid-spin does not lose the draw.
  private pending: WheelEntry | null = null;
  private loading: Promise<void> | null = null;

  readonly all = computed(() => buildEntries(this.classes(), this.mode()));
  readonly entries = computed(() => withoutEliminated(this.all(), this.eliminated()));

  load(): Promise<void> {
    this.loading ??= fetch('data/classes.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((raw) => {
        const list = parseClasses(raw);
        this.classes.set(list);
        this.failed.set(!list.length);
      })
      .catch(() => {
        this.failed.set(true);
        this.loading = null;
      });
    return this.loading;
  }

  setMode(mode: WheelMode): void {
    if (mode === this.mode()) return;
    this.mode.set(mode);
    this.reset();
  }

  setEliminate(on: boolean): void {
    this.eliminateMode.set(on);
    this.reset();
  }

  // The last result leaves the wheel only when the next spin starts, so the player still sees where it stopped.
  dropLastResult(): void {
    const last = this.result();
    if (!this.eliminateMode() || !last) return;
    this.eliminated.set(eliminate(this.eliminated(), last.id));
    // Last slice gone: clear it so the "all out" message shows.
    if (!this.entries().length) this.result.set(null);
  }

  startSpin(winner: WheelEntry, rotation: number): void {
    this.pending = winner;
    this.result.set(null);
    this.rotation.set(rotation);
  }

  settle(): void {
    if (!this.pending) return;
    this.result.set(this.pending);
    this.pending = null;
  }

  reset(): void {
    this.pending = null;
    this.eliminated.set(new Set());
    this.result.set(null);
  }
}
