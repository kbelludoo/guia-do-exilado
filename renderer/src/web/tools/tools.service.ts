import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ALARM_PRESETS, swapName } from '../background/default-names';
import { I18n } from '../i18n/i18n';
import type { UiLang } from '../background/models';

type AlarmState = 'running' | 'paused' | 'ringing';

export interface Alarm {
  id: string;
  label: string;
  // Total duration (ms), used on restart.
  total: number;
  // Epoch ms it rings, when running.
  endsAt: number | null;
  // ms left when paused.
  left: number;
  // Snoozed: this countdown (ms) in place of the total.
  span?: number;
  state: AlarmState;
  at?: boolean;
  icon?: string;
  rangAt?: number;
}

export interface Note {
  id: string;
  title: string;
  text: string;
  updated: number;
  pinned?: boolean;
  // Over the game: always shows the whole note, not only under the mouse.
  open?: boolean;
  icon?: string;
  tasks?: NoteTask[];
}

interface NoteTask {
  id: string;
  text: string;
  done: boolean;
}

export interface AlarmPreset {
  id: string;
  label: string;
  // Seconds.
  secs: number;
  icon: string;
  // Minutes of the day (19:00 = 1140): rings at that time instead of after `secs`.
  at?: number;
}

export const PRESET_ICONS = ['coffee', 'bag', 'swords', 'moon', 'flame', 'timer', 'clock', 'gem', 'heart', 'star', 'map'];

const DEFAULT_PRESETS: AlarmPreset[] = [
  { id: 'p1', label: 'Pausa rápida', secs: 300, icon: 'coffee' },
  { id: 'p2', label: 'Verificar trade', secs: 900, icon: 'bag' },
  { id: 'p3', label: 'Sessão de farm', secs: 3600, icon: 'swords' },
  { id: 'p4', label: 'Hora de descansar', secs: 7200, icon: 'moon' },
];

export interface NoteTemplate {
  id: string;
  icon: string;
  title: string;
  text: string;
  tasks: string[];
}

export function noteTemplates(lang: UiLang): NoteTemplate[] {
  const en = lang === 'en';
  return [
    { id: 'league', icon: 'target', title: en ? 'League goals' : 'Objetivos da liga', text: '', tasks: en ? ['Finish the campaign', 'Buy a better weapon', 'Complete Tier 15 maps', 'Gather 50 Divine Orbs'] : ['Completar a campanha', 'Comprar uma arma melhor', 'Completar os mapas Tier 15', 'Juntar 50 Divine Orbs'] },
    { id: 'build', icon: 'shield', title: en ? 'Build upgrades' : 'Upgrades da build', text: '', tasks: en ? ['Capped resistances', 'More life', 'Upgrade the weapon'] : ['Resistências no máximo', 'Mais vida', 'Melhorar a arma'] },
    { id: 'farm', icon: 'map', title: en ? 'Farm strategy' : 'Estratégia de farm', text: en ? 'Map, mechanic and what is worth keeping.' : 'Mapa, mecânica e o que vale guardar.', tasks: [] },
    { id: 'craft', icon: 'hammer', title: en ? 'Crafting steps' : 'Etapas de crafting', text: '', tasks: en ? ['Buy the base', 'First step', 'Second step'] : ['Comprar a base', 'Primeiro passo', 'Segundo passo'] },
    { id: 'blank', icon: 'edit', title: '', text: '', tasks: [] },
  ];
}

interface Persisted {
  alarms: Alarm[];
  notes: Note[];
  sound: boolean;
  volume: number;
  overlay: boolean;
  presets: AlarmPreset[];
  // Accumulated ms and start instant when running.
  sw: { acc: number; since: number | null };
}

const KEY = 'gde.tools.v1';
const RING_MS = 12000;
const SNOOZE_MS = 5 * 60_000;
const DAY_MIN = 24 * 60;

export function nextAt(minOfDay: number, now = Date.now()): { endsAt: number; tomorrow: boolean } {
  const d = new Date(now);
  d.setHours(Math.floor(minOfDay / 60), minOfDay % 60, 0, 0);
  const tomorrow = d.getTime() <= now;
  if (tomorrow) d.setDate(d.getDate() + 1);
  return { endsAt: d.getTime(), tomorrow };
}

export function shortDur(secs: number): string {
  if (secs < 60) return `${secs} s`;
  if (secs < 3600 && secs % 60) return `${Math.floor(secs / 60)} min ${secs % 60} s`;
  const m = Math.round(secs / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r}` : `${h} h`;
}

export function hhmm(v: number, isMinOfDay = false): string {
  const p = (n: number) => String(n).padStart(2, '0');
  if (isMinOfDay) return `${p(Math.floor(v / 60))}:${p(v % 60)}`;
  const d = new Date(v);
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function cleanPresetAt(p: AlarmPreset): AlarmPreset {
  if (p.at === undefined) return p;
  if (typeof p.at === 'number' && p.at >= 0 && p.at < DAY_MIN) return p;
  const { at: _drop, ...rest } = p;
  return rest;
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function clock(ms: number, floor = false): string {
  const s = Math.max(0, floor ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

// Lives in the main window (kept running hidden in the tray), so alarms ring with the game in focus. Does not touch the game.
@Injectable({ providedIn: 'root' })
export class ToolsService {
  private readonly saved = this.load();
  readonly alarms = signal<Alarm[]>(this.saved.alarms);
  readonly notes = signal<Note[]>(this.saved.notes);
  readonly sound = signal(this.saved.sound);
  readonly volume = signal(this.saved.volume);
  readonly overlay = signal(this.saved.overlay);
  readonly presets = signal<AlarmPreset[]>(this.saved.presets);
  // Closed with X: it comes back on the next alarm created or when one rings.
  readonly overlayClosed = signal(false);
  private readonly sw = signal(this.saved.sw);

  // Updates 4x per second, only while something is counting.
  readonly now = signal(Date.now());

  readonly ringing = computed(() => this.alarms().filter((a) => a.state === 'ringing'));

  // Only changes when the text changes, to avoid resending all the time.
  readonly hudAlarms = computed(
    () =>
      // The ones ringing come first: only three fit.
      [...this.alarms()]
        .sort((a, b) => Number(b.state === 'ringing') - Number(a.state === 'ringing'))
        .slice(0, 3)
        .map((a) => ({ label: a.label, time: a.state === 'ringing' ? '' : clock(this.leftOf(a)), ringing: a.state === 'ringing', paused: a.state === 'paused' })),
    { equal: (x, y) => JSON.stringify(x) === JSON.stringify(y) },
  );

  readonly swRunning = computed(() => this.sw().since !== null);
  readonly swElapsed = computed(() => {
    const s = this.sw();
    return s.acc + (s.since !== null ? this.now() - s.since : 0);
  });

  private ringTimer: ReturnType<typeof setInterval> | null = null;
  private ringBegan = 0;
  private ctx: AudioContext | null = null;

  private readonly i18n = inject(I18n);

  constructor() {
    setInterval(() => {
      const busy = this.alarms().some((a) => a.state === 'running') || this.swRunning();
      if (busy) this.tick();
    }, 250);
    effect(() => {
      const data: Persisted = { alarms: this.alarms(), notes: this.notes(), sound: this.sound(), volume: this.volume(), overlay: this.overlay(), presets: this.presets(), sw: this.sw() };
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch {
        /* no space or blocked: carries on without saving */
      }
    });
    // Alarms that expired while the app was closed ring when it opens.
    this.tick();
  }

  private load(): Persisted {
    const def: Persisted = { alarms: [], notes: [], sound: true, volume: 0.6, overlay: true, presets: DEFAULT_PRESETS, sw: { acc: 0, since: null } };
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return def;
      const p = JSON.parse(raw) as Partial<Persisted> | null;
      if (!p || typeof p !== 'object') return def;
      // Each field is checked: a broken or older value would break alarms and notes on every tick.
      const sw = p.sw && typeof p.sw === 'object' && typeof p.sw.acc === 'number' ? { acc: p.sw.acc, since: typeof p.sw.since === 'number' ? p.sw.since : null } : def.sw;
      return {
        alarms: Array.isArray(p.alarms) ? p.alarms.filter((a) => a && typeof a === 'object') : def.alarms,
        notes: Array.isArray(p.notes) ? p.notes.filter((n) => n && typeof n === 'object') : def.notes,
        sound: typeof p.sound === 'boolean' ? p.sound : def.sound,
        volume: typeof p.volume === 'number' && p.volume >= 0 && p.volume <= 1 ? p.volume : def.volume,
        overlay: typeof p.overlay === 'boolean' ? p.overlay : def.overlay,
        presets: Array.isArray(p.presets) ? p.presets.filter((x) => x && typeof x === 'object').map(cleanPresetAt) : def.presets,
        sw,
      };
    } catch {
      return def;
    }
  }

  private tick(): void {
    const t = Date.now();
    this.now.set(t);
    const due = this.alarms().filter((a) => a.state === 'running' && a.endsAt !== null && a.endsAt <= t);
    if (!due.length) return;
    this.alarms.update((list) => list.map((a) => (due.includes(a) ? { ...a, state: 'ringing' as const, endsAt: null, left: 0, rangAt: a.endsAt ?? t } : a)));
    this.startRinging();
  }

  addAlarm(totalMs: number, label: string, icon?: string): void {
    if (!(totalMs >= 1000)) return;
    this.push({ id: uid(), label: label.trim(), total: totalMs, endsAt: Date.now() + totalMs, left: totalMs, state: 'running', icon });
  }

  addAlarmAt(minOfDay: number, label: string, icon?: string): void {
    if (!(minOfDay >= 0 && minOfDay < DAY_MIN)) return;
    const { endsAt } = nextAt(minOfDay);
    const total = endsAt - Date.now();
    this.push({ id: uid(), label: label.trim(), total, endsAt, left: total, state: 'running', at: true, icon });
  }

  private push(a: Alarm): void {
    this.alarms.update((l) => [...l, a]);
    this.overlayClosed.set(false);
    this.now.set(Date.now());
  }

  ringDetail(a: Alarm): string {
    return a.at && a.rangAt ? this.i18n.t('tools.ring.at', { t: hhmm(a.rangAt) }) : this.i18n.t('tools.ring.timer', { d: shortDur(Math.round(a.total / 1000)) });
  }

  leftOf(a: Alarm): number {
    return a.state === 'running' && a.endsAt !== null ? Math.max(0, a.endsAt - this.now()) : a.left;
  }

  // How much of the countdown has passed, 0 to 100.
  pctOf(a: Alarm): number {
    const span = a.span ?? a.total;
    return a.state === 'ringing' ? 100 : span ? 100 - (this.leftOf(a) / span) * 100 : 0;
  }

  pauseAlarm(id: string): void {
    this.alarms.update((l) =>
      l.map((a) => (a.id === id && a.state === 'running' && a.endsAt !== null ? { ...a, state: 'paused' as const, left: Math.max(0, a.endsAt - Date.now()), endsAt: null } : a)),
    );
  }

  resumeAlarm(id: string): void {
    this.alarms.update((l) => l.map((a) => (a.id === id && a.state === 'paused' ? { ...a, state: 'running' as const, endsAt: Date.now() + a.left } : a)));
  }

  snoozeAlarm(id: string): void {
    // An alarm by the clock has no duration of its own to go back to on restart.
    const snoozed = { state: 'running' as const, left: SNOOZE_MS, span: SNOOZE_MS, at: false };
    this.alarms.update((l) => l.map((a) => (a.id === id ? { ...a, ...snoozed, endsAt: Date.now() + SNOOZE_MS, total: a.at ? SNOOZE_MS : a.total } : a)));
    this.now.set(Date.now());
    this.stopRingingIfNone();
  }

  restartAlarm(id: string): void {
    this.alarms.update((l) => l.map((a) => (a.id === id ? { ...a, state: 'running' as const, endsAt: Date.now() + a.total, left: a.total, span: undefined } : a)));
    this.stopRingingIfNone();
  }

  removeAlarm(id: string): void {
    this.alarms.update((l) => l.filter((a) => a.id !== id));
    this.stopRingingIfNone();
  }

  dismissRinging(): void {
    this.alarms.update((l) => l.filter((a) => a.state !== 'ringing'));
    this.stopRingingIfNone();
  }

  savePreset(p: { id?: string; label: string; secs: number; icon: string; at?: number }): void {
    if (!(p.secs >= 1)) return;
    const at = p.at !== undefined && p.at >= 0 && p.at < DAY_MIN ? Math.floor(p.at) : undefined;
    const label = p.label.trim() || (at !== undefined ? hhmm(at, true) : clock(p.secs * 1000));
    if (p.id) this.presets.update((l) => l.map((x) => (x.id === p.id ? { ...x, label, secs: p.secs, icon: p.icon, at } : x)));
    else this.presets.update((l) => [...l, { id: uid(), label, secs: p.secs, icon: p.icon, at }]);
  }

  removePreset(id: string): void {
    this.presets.update((l) => l.filter((p) => p.id !== id));
  }

  presetLabel(p: AlarmPreset): string {
    return swapName(p.label, ALARM_PRESETS[p.id], this.i18n.lang());
  }

  startPreset(id: string): void {
    const p = this.presets().find((x) => x.id === id);
    if (!p) return;
    if (p.at !== undefined) this.addAlarmAt(p.at, this.presetLabel(p), p.icon);
    else this.addAlarm(p.secs * 1000, this.presetLabel(p), p.icon);
  }

  swToggle(): void {
    const s = this.sw();
    this.now.set(Date.now());
    this.sw.set(s.since === null ? { acc: s.acc, since: Date.now() } : { acc: s.acc + (Date.now() - s.since), since: null });
  }

  swReset(): void {
    this.sw.set({ acc: 0, since: null });
  }

  addNote(tpl?: { icon: string; title: string; text: string; tasks: string[] }): string {
    const n: Note = {
      id: uid(),
      title: tpl?.title ?? '',
      text: tpl?.text ?? '',
      icon: tpl?.icon ?? 'edit',
      tasks: (tpl?.tasks ?? []).map((t) => ({ id: uid(), text: t, done: false })),
      updated: Date.now(),
    };
    this.notes.update((l) => [n, ...l]);
    return n.id;
  }

  updateNote(id: string, patch: Partial<Pick<Note, 'title' | 'text' | 'icon'>>): void {
    this.notes.update((l) => l.map((n) => (n.id === id ? { ...n, ...patch, updated: Date.now() } : n)));
  }

  addTask(noteId: string, text: string): void {
    const t = text.trim();
    if (!t) return;
    this.notes.update((l) => l.map((n) => (n.id === noteId ? { ...n, tasks: [...(n.tasks ?? []), { id: uid(), text: t, done: false }], updated: Date.now() } : n)));
  }

  toggleTask(noteId: string, taskId: string): void {
    this.notes.update((l) => l.map((n) => (n.id === noteId ? { ...n, tasks: (n.tasks ?? []).map((t) => (t.id === taskId ? { ...t, done: !t.done } : t)), updated: Date.now() } : n)));
  }

  removeTask(noteId: string, taskId: string): void {
    this.notes.update((l) => l.map((n) => (n.id === noteId ? { ...n, tasks: (n.tasks ?? []).filter((t) => t.id !== taskId), updated: Date.now() } : n)));
  }

  toggleOpen(id: string): void {
    this.notes.update((l) => l.map((n) => (n.id === id ? { ...n, open: !n.open } : n)));
  }

  togglePin(id: string): void {
    this.notes.update((l) => l.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)));
  }

  removeNote(id: string): void {
    this.notes.update((l) => l.filter((n) => n.id !== id));
  }

  beep(): void {
    if (!this.sound()) return;
    try {
      this.ctx ??= new AudioContext();
      const ctx = this.ctx;
      if (ctx.state === 'suspended') void ctx.resume();
      const vol = Math.min(1, Math.max(0, this.volume()));
      const start = ctx.currentTime + 0.02;
      [659.25, 783.99, 987.77].forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        const t0 = start + i * 0.18;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(0.35 * vol, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
        o.connect(g).connect(ctx.destination);
        o.start(t0);
        o.stop(t0 + 0.35);
      });
    } catch {
      /* no audio available */
    }
  }

  private startRinging(): void {
    this.overlayClosed.set(false);
    this.beep();
    // A second alarm ringing during the first gets its own 12 s.
    this.ringBegan = Date.now();
    if (this.ringTimer) return;
    this.ringTimer = setInterval(() => {
      // Repeats every 2 s for up to 12 s; then the alarm stays "rang" until dismissed.
      if (!this.ringing().length || Date.now() - this.ringBegan > RING_MS) {
        this.clearRingTimer();
        return;
      }
      this.beep();
    }, 2000);
  }

  private stopRingingIfNone(): void {
    if (!this.ringing().length) this.clearRingTimer();
  }

  private clearRingTimer(): void {
    if (this.ringTimer) clearInterval(this.ringTimer);
    this.ringTimer = null;
  }
}
