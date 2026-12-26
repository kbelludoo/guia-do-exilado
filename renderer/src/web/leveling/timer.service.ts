import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { I18n } from '../i18n/i18n';
import { LogWatcherService } from '../background/log-watcher.service';
import { PersistedStateService } from './persisted-state.service';
import { restartDecision, seedSeconds } from './timer-reset';
import type { LogLevelEvent, TimerProgress, TimerRun } from '../background/models';

import { CAMPAIGN_ACTS, ENDGAME_ACT } from './campaign-acts';

export const TIMER_ACTS = CAMPAIGN_ACTS;
// Runs saved before 03/12/2026 had 7 slots: acts 1–4 and the three removed interludes.
const LEGACY_SLOTS = 7;
const LEGACY_LAST_ACT = 4;
const CSV_FILE = 'campanhas-poe2.csv';

// Only acts 1–4 are kept; a run already past act 4 is done.
function migrateRun(r: TimerRun, currentAct = 1): { run: TimerRun; currentAct: number } {
  if (r.lastAct || r.acts.length !== LEGACY_SLOTS) return { run: r, currentAct };
  const acts = [...r.acts.slice(0, LEGACY_LAST_ACT), ...Array(TIMER_ACTS - LEGACY_LAST_ACT).fill(0)];
  const pastLast = currentAct > LEGACY_LAST_ACT;
  return { run: { ...r, acts, lastAct: LEGACY_LAST_ACT, finished: r.finished || pastLast }, currentAct: Math.min(currentAct, LEGACY_LAST_ACT) };
}

function addTo(r: TimerRun, act: number, secs: number, deaths: number): TimerRun {
  return { ...r, acts: r.acts.map((s, i) => (i === act - 1 ? s + secs : s)), ...(deaths && { deaths: (r.deaths ?? 0) + deaths }) };
}

export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export type TimerReason = '' | 'off' | 'manual' | 'nogame' | 'afk';

export interface PlayTime {
  secs: number;
  deaths: number;
}

// No input for this long counts as AFK.
const AFK_SECONDS = 10;

// Counts while the game is open; stops only on manual pause, AFK or campaign end (alt-tab, hideout and login still count).
@Injectable({ providedIn: 'root' })
export class TimerService {
  private cfg = inject(ConfigService);
  private log = inject(LogWatcherService);
  private data = inject(DataService);
  private state = inject(PersistedStateService);
  private i18n = inject(I18n);

  readonly run = signal<TimerRun | null>(null);
  readonly currentAct = signal(1);
  readonly manualPause = signal(false);
  readonly history = signal<TimerRun[]>([]);
  readonly lastCsv = signal<string | null>(null);
  // Usually the file is open in Excel.
  readonly csvFailed = signal(false);

  private lastTick = Date.now();
  private owner = '';
  // The level-up that brought this character in: its run is already set.
  private broughtBy: LogLevelEvent | null = null;
  // Played since the last login, whoever it is and whatever the run on screen does.
  private session = { secs: 0, deaths: 0, runId: '', paused: false };
  // The run on screen is not the one being played.
  frozen = false;
  // So the first minutes of a new character are not lost.
  private firstAreaAt = 0;
  private lastArea = '';

  readonly pauseReason = computed<TimerReason>(() => {
    const t = this.cfg.config().timer;
    const env = this.log.env();
    if (!t.enabled) return 'off';
    if (this.manualPause()) return 'manual';
    // Game closed: only counts while the game runs.
    if (env.focusDetection && env.gameMissing) return 'nogame';
    if (env.idleSec >= AFK_SECONDS) return 'afk';
    return '';
  });

  readonly status = computed<'idle' | 'running' | 'paused' | 'finished'>(() => {
    const r = this.run();
    if (!r) return 'idle';
    if (r.finished) return 'finished';
    return this.pauseReason() ? 'paused' : 'running';
  });

  // The last act with guide steps.
  readonly lastAct = computed(() => {
    const steps = this.data.allSteps();
    // Guide not loaded yet: no act counts as the last one, so an early area change does not end the run.
    return steps.length ? Math.min(TIMER_ACTS, Math.max(1, ...steps.map((s) => s.act))) : TIMER_ACTS;
  });

  readonly actSeconds = computed(() => {
    const r = this.run();
    if (!r) return 0;
    return r.finished ? r.acts[(r.lastAct ?? this.lastAct()) - 1] ?? 0 : r.acts[this.currentAct() - 1] ?? 0;
  });
  readonly totalSeconds = computed(() => (this.run()?.acts ?? []).reduce((a, b) => a + b, 0));
  readonly totalLabel = computed(() => formatSeconds(this.totalSeconds()));
  readonly actLabel = computed(() => formatSeconds(this.actSeconds()));

  init(): void {
    const st = this.state.get().timer;
    const cur = st.run ? migrateRun(st.run, st.currentAct || 1) : { run: null, currentAct: st.currentAct || 1 };
    this.run.set(cur.run);
    this.currentAct.set(cur.currentAct);
    this.manualPause.set(!!st.manualPause);
    const history = this.state.get().history.map((r) => migrateRun(r).run);
    // A run that was in an interlude when the app updated is finished now: it goes into the records too.
    const ended = cur.run && cur.run.finished && st.run && !st.run.finished ? cur.run : null;
    this.history.set(ended && !history.some((r) => r.id === ended.id) ? [ended, ...history].slice(0, 50) : history);
    if (cur.run !== st.run) this.persist(true);

    this.log.areaEntered$.subscribe((ev) => this.onArea(ev.areaId));
    this.log.levelUp$.subscribe((ev) => this.onLevel(ev));
    this.log.death$.subscribe(() => this.onDeath());
    this.lastTick = Date.now();
    setInterval(() => this.tick(), 1000);
  }

  start(): void {
    if (this.run() && !this.run()!.finished) {
      this.manualPause.set(false);
      if (!this.frozen) this.session.paused = false;
      this.persist();
      return;
    }
    const act = Math.min(this.lastAct(), Math.max(1, this.data.actOf(this.log.areaId()) ?? 1));
    const run = { ...this.newRun(), character: this.owner || this.log.character() || undefined };
    this.run.set(run);
    if (!this.frozen) this.session = { ...this.session, runId: run.id, paused: false };
    this.currentAct.set(act);
    this.manualPause.set(false);
    this.persist(true);
  }

  togglePause(): void {
    if (!this.run()) return this.start();
    this.manualPause.update((v) => !v);
    if (!this.frozen) this.session.paused = this.manualPause();
    this.persist(true);
  }

  reset(): void {
    this.run.set(null);
    this.currentAct.set(1);
    this.manualPause.set(false);
    this.persist(true);
  }

  snapshot(): TimerProgress {
    return { run: this.run(), currentAct: this.currentAct(), manualPause: this.manualPause() };
  }

  beginSession(): void {
    this.session = { secs: 0, deaths: 0, runId: '', paused: false };
  }

  sessionTime(): PlayTime {
    return { secs: this.session.secs, deaths: this.session.deaths };
  }

  // Time played while the run was not on screen; a finished or paused run stays as it is.
  plus(p: TimerProgress, time: PlayTime | null): TimerProgress {
    return time && p.run && !p.run.finished && !p.manualPause ? { ...p, run: addTo(p.run, p.currentAct, time.secs, time.deaths) } : p;
  }

  // Another character took over: its own run goes on, or it starts one if the timer was in use.
  takeOver(character: string, saved: TimerProgress | null, played: PlayTime | null, ev: LogLevelEvent | null): void {
    this.owner = character;
    this.broughtBy = ev;
    const live = this.run();
    // A run started in this session is already this character's.
    const own = !!played && !!live && live.id === this.session.runId;
    if (own && (!saved?.run || saved.run.finished)) {
      this.setRun(live, this.currentAct(), character);
    } else if (saved) {
      const cur = saved.run ? migrateRun(saved.run, saved.currentAct || 1) : { run: null, currentAct: saved.currentAct || 1 };
      const { run } = this.plus({ ...cur, manualPause: !!saved.manualPause }, played);
      this.setRun(run, cur.currentAct, character);
      this.manualPause.set(!!saved.manualPause);
    } else {
      const act = this.data.actOf(this.log.areaId());
      const inUse = !!live && !live.finished && !!act && act <= this.lastAct();
      this.setRun(inUse ? addTo(this.newRun(), act, played?.secs ?? 0, played?.deaths ?? 0) : null, inUse ? act : 1, character);
      this.manualPause.set(false);
    }
    this.persist(true);
  }

  // The character was made anew: its old run goes to the records.
  archive(run: TimerRun | null): void {
    if (!run || run.finished || !run.acts.some((s) => s > 0)) return;
    this.history.update((h) => [run, ...h.filter((x) => x.id !== run.id)].slice(0, 50));
    this.persist(true);
  }

  private setRun(run: TimerRun | null, act: number, character: string): void {
    this.run.set(run && { ...run, character });
    this.currentAct.set(act);
  }

  private newRun(): TimerRun {
    return { id: crypto.randomUUID(), startedAt: new Date().toISOString(), acts: Array(TIMER_ACTS).fill(0), finished: false };
  }

  private tick(): void {
    const now = Date.now();
    // Caps the increment so time the PC was asleep/frozen is not added, and a clock set back adds nothing.
    const delta = Math.max(0, Math.min(2, (now - this.lastTick) / 1000));
    this.lastTick = now;
    const env = this.log.env();
    const away = !this.cfg.config().timer.enabled || (env.focusDetection && env.gameMissing) || env.idleSec >= AFK_SECONDS;
    if (!away && !this.session.paused) this.session.secs += delta;
    const r = this.run();
    if (!r || r.finished || this.frozen || this.pauseReason()) return;
    const acts = [...r.acts];
    acts[this.currentAct() - 1] += delta;
    this.run.set({ ...r, acts });
    this.persist();
  }

  // New character (level ≤ 2, another name, or the same name made anew): the old run no longer counts; a just-started run only swaps the owner.
  private onLevel(ev: LogLevelEvent): void {
    const { character, level } = ev;
    const r = this.run();
    if (!r || r.finished || !character) return;
    const decision = ev === this.broughtBy ? 'keep' : restartDecision({
      owner: r.character,
      character,
      level,
      // A party member at level 2 while you are in another act does not count as a new character.
      inFirstAct: (this.data.actOf(this.log.areaId()) ?? 1) <= 1,
      startedAtMs: new Date(r.startedAt).getTime(),
      nowMs: Date.now(),
      totalSeconds: this.totalSeconds(),
      currentAct: this.currentAct(),
      firstAreaAt: this.firstAreaAt,
    });
    if (decision === 'restart') return this.restartFor(r, character);
    if (decision === 'adopt') {
      this.run.set({ ...r, character });
      // A level-2 owner swap is saved at once, as before; adopting a higher-level owner can wait.
      this.persist(level <= 2);
      return;
    }
    if (r.character !== character) return;
    // The run owner levelling up in a later act confirms a jump that onArea does not accept on its own (app closed for a while).
    const act = this.data.actOf(this.log.areaId()) ?? 0;
    if (act <= this.lastAct() && act > this.currentAct()) this.enterAct(act);
  }

  private restartFor(r: TimerRun, character: string): void {
    if (this.totalSeconds() > 0) {
      this.history.update((h) => [r, ...h.filter((x) => x.id !== r.id)].slice(0, 50));
      this.autoExport();
    }
    const acts: number[] = Array(TIMER_ACTS).fill(0);
    acts[0] = seedSeconds(this.firstAreaAt, new Date(r.startedAt).getTime(), Date.now());
    this.run.set({ ...this.newRun(), acts, character });
    this.currentAct.set(1);
    this.manualPause.set(false);
    this.persist(true);
  }

  private onArea(areaId: string): void {
    // Coming back from Act 1 (town, death) is the same character; arriving from elsewhere is a fresh start.
    if (areaId === 'g1_1' && this.data.actOf(this.lastArea) !== 1 && !/hideout/i.test(this.lastArea)) this.firstAreaAt = Date.now();
    this.lastArea = areaId;
    if (this.frozen) return;
    const t = this.cfg.config().timer;
    if (t.enabled && t.autoStart && areaId === 'g1_1' && (!this.run() || this.run()!.finished)) {
      this.start();
      return;
    }
    const r = this.run();
    if (!r || r.finished) return;
    const act = this.data.actOf(areaId);
    if (!act) return;
    if (act >= ENDGAME_ACT || act > this.lastAct()) {
      // Past the last act: campaign over (only for a run that got there, not another character).
      if (this.currentAct() >= this.lastAct()) this.finish();
      return;
    }
    // One act at a time: a bigger jump is most likely another character.
    if (act === this.currentAct() + 1) this.enterAct(act);
  }

  private onDeath(): void {
    this.session.deaths++;
    if (this.frozen) return;
    const r = this.run();
    if (!r || r.finished) return;
    this.run.set({ ...r, deaths: (r.deaths ?? 0) + 1 });
    this.persist(true);
  }

  private enterAct(act: number): void {
    this.currentAct.set(act);
    this.persist(true);
    this.autoExport();
  }

  private finish(): void {
    const r = this.run();
    if (!r) return;
    // A run started before new acts got a guide may have gone further than the last act it was made with.
    const done = { ...r, finished: true, lastAct: Math.max(r.lastAct ?? this.lastAct(), this.currentAct()) };
    this.run.set(done);
    this.history.update((h) => [done, ...h.filter((x) => x.id !== done.id)].slice(0, 50));
    this.persist(true);
    this.autoExport();
  }

  private persist(immediate = false): void {
    this.state.update((s) => {
      s.timer = this.snapshot();
      s.history = this.history();
    }, immediate);
  }

  // ';' separated for Excel in pt-BR.
  async exportCsv(): Promise<string> {
    const header = [this.i18n.t('timer.csv.date'), ...Array.from({ length: TIMER_ACTS }, (_, i) => this.i18n.actLabel(i + 1)), this.i18n.t('timer.total'), this.i18n.t('timer.csv.done')];
    const runs = [...this.history()];
    const cur = this.run();
    if (cur && !runs.some((r) => r.id === cur.id)) runs.unshift(cur);
    const rows = runs.map((r) => {
      const date = new Date(r.startedAt).toLocaleString(this.i18n.locale());
      const acts = r.acts.map((s) => (s > 0 ? formatSeconds(s) : ''));
      const total = formatSeconds(r.acts.reduce((a, b) => a + b, 0));
      return [date, ...acts, total, r.finished ? this.i18n.t('timer.csv.yes') : this.i18n.t('timer.csv.no')];
    });
    const csv = [header, ...rows].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    try {
      const file = await bridge.files.saveExport(CSV_FILE, csv);
      this.lastCsv.set(file);
      this.csvFailed.set(false);
      return file;
    } catch (err) {
      this.csvFailed.set(true);
      throw err;
    }
  }

  private autoExport(): void {
    void this.exportCsv().catch(() => undefined);
  }
}
