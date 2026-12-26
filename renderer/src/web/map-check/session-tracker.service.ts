import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { LogWatcherService } from '../background/log-watcher.service';
import { I18n } from '../i18n/i18n';
import { type MapRun, MapTrackerService } from './map-tracker.service';
import {
  type MapSession,
  type SessionMap,
  type TrackerState,
  csvLine,
  formatDuration,
  isSession,
  keepSession,
  mapsBetween,
  mergeMaps,
  newSession,
  normalizeSession,
  pushSession,
  resumeOrClose,
  shouldAutoOpen,
  summarize,
  tick,
} from './session-core';

const KEY = 'gde.sessions.v1';
const TICK_MS = 1000;
const SAVE_EVERY_MS = 15_000;
// The map run is logged a moment before the session starts on the same area line.
const RUN_SLACK_MS = 5000;

interface Stored {
  list: MapSession[];
  open: MapSession | null;
}

// Only from Client.txt and the system idle time; reads neither the screen nor the game.
@Injectable({ providedIn: 'root' })
export class SessionTrackerService {
  private log = inject(LogWatcherService);
  private cfg = inject(ConfigService);
  private maps = inject(MapTrackerService);
  private data = inject(DataService);
  private i18n = inject(I18n);

  readonly sessions = signal<MapSession[]>([]);
  readonly current = signal<MapSession | null>(null);
  // End-of-session card in the main window.
  readonly recap = signal<MapSession | null>(null);
  // "See details": the Sessions screen opens on this session.
  readonly openRequest = signal<string | null>(null);
  readonly lastCsv = signal<string | null>(null);
  readonly csvFailed = signal(false);

  readonly currentMaps = computed<SessionMap[]>(() => {
    const s = this.current();
    return s ? this.mapsSince(s, this.maps.runs()) : [];
  });

  private state: TrackerState = { open: null, lastTick: Date.now(), loadingSince: null, lastLogAt: Date.now() };
  // Play time added since the app opened: a session only resumed from disk does not pop the card.
  private liveSecs = 0;
  // Null until the main process sends the first real game status.
  private wasMissing: boolean | null = null;
  // The game was in front or wrote a new area since the app opened; main reports "missing" only after 8 s.
  private gameSeen = false;
  private lastSave = 0;
  // Character selection screen: no area of the game counts.
  private atLogin = false;
  // The area read from the log when the app opened was already checked (or is too old to trust).
  private startAreaDone = false;

  constructor() {
    const stored = this.load();
    const idleMin = this.cfg.config().sessions?.idleMin;
    const { open, closed } = resumeOrClose(stored.open, Date.now(), idleMin);
    let list = stored.list;
    if (closed && keepSession(closed)) list = pushSession(list, this.withMaps(closed));
    this.sessions.set(list);
    this.state = { ...this.state, open, lastLogAt: open ? open.end : Date.now() };
    this.current.set(open);
    this.save();

    this.log.areaEntered$.subscribe(() => this.onArea());
    this.log.login$.subscribe(() => {
      this.atLogin = true;
      this.startAreaDone = true;
    });
    this.maps.cleared$.subscribe((runs) => this.keepCleared(runs));
    this.log.sceneLoaded$.subscribe(() => (this.state = { ...this.state, loadingSince: null, lastLogAt: Date.now() }));
    this.log.death$.subscribe(() => this.patchOpen((s) => ({ ...s, deaths: s.deaths + 1 })));
    this.log.levelUp$.subscribe((ev) => this.patchOpen((s) => ({ ...s, levels: s.levels + 1, level: ev.level, character: ev.character || s.character })));
    setInterval(() => this.onTick(), TICK_MS);
  }

  summaryOf(s: MapSession): ReturnType<typeof summarize> {
    return summarize(this.isOpen(s) ? { ...s, maps: this.currentMaps() } : s);
  }

  mapsOf(s: MapSession): SessionMap[] {
    return this.isOpen(s) ? this.currentMaps() : s.maps;
  }

  isOpen(s: MapSession | null): boolean {
    return !!s && this.current()?.id === s.id;
  }

  mapName(mapId: string): string {
    const m = this.maps.maps().find((x) => x.id === mapId || x.aliases?.includes(mapId));
    return m ? this.data.gameName(m.name, 'areas') : mapId;
  }

  showDetails(id: string): void {
    this.openRequest.set(id);
    this.recap.set(null);
  }

  closeRecap(): void {
    this.recap.set(null);
  }

  clear(): void {
    this.sessions.set([]);
    this.save();
  }

  async exportCsv(): Promise<string> {
    const t = (k: string): string => this.i18n.t(k);
    const header = [t('sess.csv.date'), t('sess.csv.start'), t('sess.csv.end'), t('sess.csv.character'), t('sess.played'), t('sess.time.map'), t('sess.time.hideout'), t('sess.time.town'), t('sess.time.loading'), t('sess.time.other'), t('sess.maps'), t('sess.perHour'), t('sess.avg'), t('sess.deaths'), t('sess.levels')];
    const locale = this.i18n.locale();
    const cur = this.current();
    const all = cur ? [cur, ...this.sessions()] : this.sessions();
    const rows = all.map((s) => {
      const sum = this.summaryOf(s);
      const time = (ms: number): string => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
      return [new Date(s.start).toLocaleDateString(locale), time(s.start), time(s.end), s.character, formatDuration(sum.played), formatDuration(s.time.map), formatDuration(s.time.hideout), formatDuration(s.time.town), formatDuration(s.time.loading), formatDuration(s.time.other), sum.maps, sum.perHour.toLocaleString(locale), formatDuration(sum.avgSecs), s.deaths, s.levels];
    });
    const csv = [header, ...rows].map(csvLine).join('\r\n');
    try {
      const file = await bridge.files.saveExport(t('sess.csv.file'), csv);
      this.lastCsv.set(file);
      this.csvFailed.set(false);
      return file;
    } catch (err) {
      this.csvFailed.set(true);
      throw err;
    }
  }

  private onArea(): void {
    const now = Date.now();
    this.atLogin = false;
    this.startAreaDone = true;
    this.gameSeen = true;
    if (!this.state.open) return this.open(now, now);
    this.state = { ...this.state, loadingSince: now, lastLogAt: now };
  }

  private open(now: number, loadingSince: number | null): void {
    const s = newSession(now, this.log.character(), this.log.level());
    this.state = { open: s, lastTick: now, loadingSince, lastLogAt: now };
    this.current.set(s);
    this.save();
  }

  private patchOpen(fn: (s: MapSession) => MapSession): void {
    const open = this.state.open;
    if (!open) return;
    const next = fn(open);
    this.state = { ...this.state, open: next, lastLogAt: Date.now() };
    this.current.set(next);
  }

  // Without focus detection the game cannot be seen: sessions start only on an area change and end after
  // the idle limit with no input or with no new Client.txt line.
  private onTick(): void {
    const now = Date.now();
    const env = this.log.env();
    // The placeholder status before the main process answers says nothing about the game.
    if (env.gameMissing === undefined) {
      this.state = { ...this.state, lastTick: now };
      return;
    }
    const blind = !env.focusDetection;
    const missing = !blind && env.gameMissing;
    if (!blind && env.poeFocused) this.gameSeen = true;
    if (this.wasMissing === null) {
      this.wasMissing = missing;
      // Resumed from disk but the game is already closed: ends quietly.
      const resumed = this.state.open;
      if (missing && resumed) {
        this.state = { ...this.state, open: null, lastTick: now, loadingSince: null };
        return this.finish({ ...resumed, endedBy: 'app' });
      }
    }
    // Only the moment the game goes away counts: a stale "missing" from before the game opened does not.
    const gameGone = missing && !this.wasMissing;
    this.wasMissing = missing;
    const areaId = this.atLogin ? null : this.log.areaId();
    // A game opened after the app starts at the login screen: the area on file is not where the player is.
    if (missing) this.startAreaDone = true;
    if (!this.startAreaDone && !blind && env.poeFocused && areaId) this.startAreaDone = this.maps.resume(areaId, this.log.areaLevel() ?? 0, this.log.areaSeed());
    if (shouldAutoOpen({ hasOpen: !!this.state.open, focusDetection: !blind, poeFocused: env.poeFocused, gameMissing: missing, idleSec: env.idleSec, areaId, atLogin: this.atLogin })) this.open(now, null);
    const before = this.state.open ? this.state.open.time : null;
    const { state, ended } = tick(this.state, {
      now,
      areaId,
      idleSec: env.idleSec,
      gameGone,
      paused: missing || (!blind && !this.gameSeen),
      blind,
      idleEndMin: this.cfg.config().sessions?.idleMin ?? 30,
    });
    this.state = state;
    // The game never showed up in this run: a resumed session ends without the card.
    if (ended) return this.finish(ended.endedBy === 'closed' && !this.gameSeen ? { ...ended, endedBy: 'app' } : ended);
    if (state.open && before && state.open.time !== before) {
      this.liveSecs += 1;
      this.current.set(state.open);
    }
    if (state.open && Date.now() - this.lastSave >= SAVE_EVERY_MS) this.save();
  }

  private finish(ended: MapSession): void {
    if (ended.endedBy === 'closed') this.maps.flush();
    else this.maps.settle(ended.end);
    const s = this.withMaps(ended);
    const live = this.liveSecs;
    this.liveSecs = 0;
    this.current.set(null);
    if (keepSession(s)) {
      this.sessions.update((l) => pushSession(l, s));
      if (s.endedBy === 'closed' && live > 0 && this.cfg.config().sessions?.summary !== false) {
        this.recap.set(s);
        bridge.sessions.reveal();
      }
    }
    this.save();
  }

  private withMaps(s: MapSession): MapSession {
    return { ...s, maps: this.mapsSince(s, this.maps.runs(), s.end) };
  }

  // `s.maps` of an open session: only the ones cleared from the map history meanwhile.
  private mapsSince(s: MapSession, runs: readonly MapRun[], end = Number.MAX_SAFE_INTEGER): SessionMap[] {
    return mergeMaps(s.maps, mapsBetween(runs, s.start - RUN_SLACK_MS, end));
  }

  private keepCleared(runs: readonly MapRun[]): void {
    const open = this.state.open;
    if (!open) return;
    const next = { ...open, maps: this.mapsSince(open, runs) };
    this.state = { ...this.state, open: next };
    this.current.set(next);
    this.save();
  }

  private load(): Stored {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (!raw || typeof raw !== 'object') return { list: [], open: null };
      const r = raw as Partial<Stored>;
      // A damaged value must not stop the screen from opening.
      const list = Array.isArray(r.list) ? r.list.filter(isSession).map(normalizeSession) : [];
      const open = isSession(r.open) ? normalizeSession(r.open) : null;
      return { list, open };
    } catch {
      return { list: [], open: null };
    }
  }

  private save(): void {
    this.lastSave = Date.now();
    try {
      localStorage.setItem(KEY, JSON.stringify({ list: this.sessions(), open: this.state.open } satisfies Stored));
    } catch {
      /* no space left: carries on without saving */
    }
  }
}
