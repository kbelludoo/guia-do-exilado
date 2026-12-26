import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';
import { bridge, type VouchReminder } from '../background/bridge';
import { I18n } from '../i18n/i18n';
import { cardFor, dueReminders } from './vouch-due';

const TICK_MS = 60_000;
const NOTE_MS = 4000;

export interface ReminderNote {
  text: string;
  bad: boolean;
}

// Purchases waiting for a rating. The clock is local: only sending a rating reaches the server.
@Injectable({ providedIn: 'root' })
export class VouchRemindersService {
  private i18n = inject(I18n);
  private readonly all = signal<readonly VouchReminder[]>([]);
  // "Later": out of the way until the bar button or the next start of the app.
  private readonly put = signal<ReadonlySet<number>>(new Set());
  readonly now = signal(Date.now());
  readonly due = computed(() => dueReminders(this.all(), this.now()));
  private readonly card = linkedSignal<readonly VouchReminder[], VouchReminder | undefined>({
    source: () => this.due().filter((r) => !this.put().has(r.id)),
    computation: (waiting, prev) => cardFor(waiting, prev?.value?.id ?? 0),
  });
  readonly shown = computed(() => [this.card()].filter((r) => !!r));
  // An open History screen marks these without reading the list again.
  readonly rated = signal<ReadonlySet<number>>(new Set());
  // Id being sent; 0 = none.
  readonly sending = signal(0);
  readonly errors = signal<Readonly<Record<number, string>>>({});
  readonly note = signal<ReminderNote | null>(null);
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private started = false;

  init(): void {
    if (this.started) return;
    this.started = true;
    bridge.services.onReminders((list) => this.set(list));
    void bridge.services
      .reminders()
      .then((list) => this.set(list))
      .catch(() => undefined);
    setInterval(() => this.all().length && this.now.set(Date.now()), TICK_MS);
  }

  private set(list: readonly VouchReminder[]): void {
    this.now.set(Date.now());
    this.all.set(list);
  }

  later(id: number): void {
    this.put.update((s) => new Set([...s, id]));
  }

  // Bar button: opens the first card again, or puts them all away when one is open.
  toggle(): void {
    this.put.set(this.shown().length ? new Set(this.due().map((r) => r.id)) : new Set());
  }

  async dismiss(id: number): Promise<void> {
    await bridge.services.dismissReminder(id);
    this.say(this.i18n.t('svc.remind.gone'), false);
  }

  async rate(id: number, stars: number, text: string): Promise<void> {
    if (this.sending()) return;
    this.sending.set(id);
    this.errors.update(({ [id]: _old, ...rest }) => rest);
    try {
      const r = await bridge.services.rateReminder(id, stars, text);
      if (r.ok) {
        this.rated.update((s) => new Set([...s, id]));
        this.say(this.i18n.t('svc.remind.sent'), false);
      } else if (this.all().some((x) => x.id === id)) this.errors.update((e) => ({ ...e, [id]: r.error }));
      // Refused for good: the card is already gone, so the reason shows by itself.
      else this.say(r.error, true);
    } finally {
      this.sending.set(0);
    }
  }

  private say(text: string, bad: boolean): void {
    this.note.set({ text, bad });
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.note.set(null), NOTE_MS);
  }
}
