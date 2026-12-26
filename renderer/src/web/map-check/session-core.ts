type AreaKind = 'map' | 'hideout' | 'town' | 'other';
export type TimeKind = AreaKind | 'loading';
type SessionEnd = 'closed' | 'idle' | 'app';

export interface SessionMap {
  mapId: string;
  level: number;
  at: number;
  secs: number;
  deaths: number;
}

export interface MapSession {
  id: string;
  start: number;
  // Last moment with play time (AFK at the end is left out).
  end: number;
  character: string;
  level: number | null;
  levels: number;
  deaths: number;
  time: Record<TimeKind, number>;
  maps: SessionMap[];
  endedBy?: SessionEnd;
}

export interface TrackerState {
  open: MapSession | null;
  lastTick: number;
  loadingSince: number | null;
  // Last Client.txt line seen while the session is open.
  lastLogAt: number;
}

interface TickInput {
  now: number;
  areaId: string | null;
  idleSec: number;
  gameGone: boolean;
  // No time counts while the game window is missing (or not yet confirmed).
  paused: boolean;
  // Focus detection off: the game cannot be seen, so a long gap in Client.txt ends the session.
  blind: boolean;
  idleEndMin: number;
}

interface AutoOpenInput {
  hasOpen: boolean;
  focusDetection: boolean;
  poeFocused: boolean;
  gameMissing: boolean;
  idleSec: number;
  areaId: string | null;
  atLogin: boolean;
}

export const MAX_SESSIONS = 100;
// Same AFK rule as the campaign timer.
export const AFK_SECONDS = 10;
export const IDLE_END_DEFAULT_MIN = 30;
const IDLE_END_MIN_MIN = 5;
const IDLE_END_MAX_MIN = 240;
// Shorter than this is a quick peek, not a session.
const MIN_SESSION_SECS = 60;
// A sleeping PC or a stalled timer must not add a big jump at once.
const MAX_STEP_MS = 5000;
// No "loaded" line after this long: the rest is not counted as loading.
const MAX_LOAD_MS = 2 * 60 * 1000;

export const TIME_KINDS: readonly TimeKind[] = ['map', 'hideout', 'town', 'loading', 'other'];

export function emptyTime(): Record<TimeKind, number> {
  return { map: 0, hideout: 0, town: 0, loading: 0, other: 0 };
}

// Endgame places that are a run of their own but have no "Map" in the id: [area id, id in atlas-maps.json].
const RUNS: readonly (readonly [RegExp, string])[] = [
  [/^expeditionlogbook_/, 'expeditionlogbook'],
  [/^ritualleagueboss/, 'ritualleagueboss'],
  [/^breachdomain/, 'breachdomain_01'],
];

export function runWithoutMapId(areaId: string): string | null {
  const id = areaId.toLowerCase();
  return RUNS.find(([re]) => re.test(id))?.[1] ?? null;
}

// Opened from inside a map: its time and deaths are part of that map.
export function isInsideMap(areaId: string): boolean {
  return /^abyss_(depths|boss)/i.test(areaId);
}

export function areaKind(areaId: string | null | undefined): AreaKind {
  const id = (areaId ?? '').toLowerCase();
  if (!id) return 'other';
  if (id.includes('hideout')) return 'hideout';
  if (id.endsWith('town')) return 'town';
  if (id.startsWith('map') || runWithoutMapId(id) || isInsideMap(id)) return 'map';
  return 'other';
}

export function clampIdleEnd(min: unknown): number {
  const n = Math.round(Number(min));
  if (!Number.isFinite(n) || n <= 0) return IDLE_END_DEFAULT_MIN;
  return Math.max(IDLE_END_MIN_MIN, Math.min(IDLE_END_MAX_MIN, n));
}

export function newSession(now: number, character: string, level: number | null): MapSession {
  return { id: String(now), start: now, end: now, character, level, levels: 0, deaths: 0, time: emptyTime(), maps: [] };
}

export function playedSecs(s: Pick<MapSession, 'time'>): number {
  return TIME_KINDS.reduce((a, k) => a + (s.time[k] || 0), 0);
}

function isLoading(st: TrackerState, now: number): boolean {
  return st.loadingSince !== null && now - st.loadingSince < MAX_LOAD_MS;
}

// One second of the clock: adds play time, or ends the session when the game closed or the player stopped too long.
export function tick(st: TrackerState, input: TickInput): { state: TrackerState; ended: MapSession | null } {
  const { now } = input;
  const stepMs = Math.max(0, Math.min(now - st.lastTick, MAX_STEP_MS));
  const open = st.open;
  if (!open) return { state: { ...st, lastTick: now }, ended: null };
  const endMs = clampIdleEnd(input.idleEndMin) * 60 * 1000;
  const close = (endedBy: SessionEnd): { state: TrackerState; ended: MapSession } => ({ state: { ...st, open: null, lastTick: now, loadingSince: null }, ended: { ...open, endedBy } });
  if (input.gameGone) return close('closed');
  if (input.idleSec * 1000 >= endMs) return close('idle');
  if (input.blind && now - st.lastLogAt >= endMs) return close('idle');
  if (input.paused) return { state: { ...st, lastTick: now }, ended: null };
  const loading = isLoading(st, now);
  // Loading screens take no input, so they count even when the player is still.
  if (!loading && input.idleSec >= AFK_SECONDS) return { state: { ...st, lastTick: now }, ended: null };
  const kind: TimeKind = loading ? 'loading' : areaKind(input.areaId);
  const next: MapSession = { ...open, end: now, time: { ...open.time, [kind]: open.time[kind] + stepMs / 1000 } };
  return { state: { ...st, open: next, lastTick: now }, ended: null };
}

// The player is back in the game with no session open (after an idle end, or the app opened with the game already in an area).
export function shouldAutoOpen(c: AutoOpenInput): boolean {
  return !c.hasOpen && c.focusDetection && c.poeFocused && !c.gameMissing && c.idleSec < AFK_SECONDS && !!c.areaId && !c.atLogin;
}

export function keepSession(s: MapSession): boolean {
  return playedSecs(s) >= MIN_SESSION_SECS || s.maps.length > 0;
}

export function pushSession(list: readonly MapSession[], s: MapSession, max = MAX_SESSIONS): MapSession[] {
  return [s, ...list.filter((x) => x.id !== s.id)].slice(0, max);
}

export function mapsBetween<T extends SessionMap>(runs: readonly T[], start: number, end: number): SessionMap[] {
  return runs
    .filter((r) => r.at >= start && r.at <= end && r.secs > 0)
    .map((r) => ({ mapId: r.mapId, level: r.level, at: r.at, secs: r.secs, deaths: r.deaths }));
}

// After a history clear the map in progress starts again from zero with the same start: both parts are one map.
export function mergeMaps(kept: readonly SessionMap[], live: readonly SessionMap[]): SessionMap[] {
  const twin = (list: readonly SessionMap[], m: SessionMap) => list.find((x) => x.at === m.at && x.mapId === m.mapId);
  const joined = kept.map((k) => {
    const m = twin(live, k);
    return m ? { ...k, secs: k.secs + m.secs, deaths: k.deaths + m.deaths } : k;
  });
  return [...joined, ...live.filter((m) => !twin(kept, m))];
}

// A session saved by an app that closed: kept open only if the player could still be in the same sitting.
export function resumeOrClose(open: MapSession | null, now: number, idleEndMin: number): { open: MapSession | null; closed: MapSession | null } {
  if (!open) return { open: null, closed: null };
  if (now - open.end < clampIdleEnd(idleEndMin) * 60 * 1000) return { open, closed: null };
  return { open: null, closed: { ...open, endedBy: 'app' } };
}

interface SessionSummary {
  played: number;
  maps: number;
  perHour: number;
  avgSecs: number;
  mapShare: number;
  fastest: SessionMap | null;
  slowest: SessionMap | null;
}

export function summarize(s: Pick<MapSession, 'time' | 'maps'>): SessionSummary {
  const played = playedSecs(s);
  const maps = s.maps.length;
  const total = s.maps.reduce((a, m) => a + m.secs, 0);
  let fastest: SessionMap | null = null;
  let slowest: SessionMap | null = null;
  for (const m of s.maps) {
    if (!fastest || m.secs < fastest.secs) fastest = m;
    if (!slowest || m.secs > slowest.secs) slowest = m;
  }
  return {
    played,
    maps,
    perHour: played > 0 ? Math.round((maps / (played / 3600)) * 10) / 10 : 0,
    avgSecs: maps ? Math.round(total / maps) : 0,
    mapShare: played > 0 ? Math.round((s.time.map / played) * 100) : 0,
    fastest: maps > 1 ? fastest : null,
    slowest: maps > 1 ? slowest : null,
  };
}

// Whole percentages that always add up to 100 (largest remainder), in TIME_KINDS order.
export function timeShares(time: Record<TimeKind, number>): Record<TimeKind, number> {
  const total = TIME_KINDS.reduce((a, k) => a + (time[k] || 0), 0);
  const out = emptyTime();
  if (total <= 0) return out;
  const raw = TIME_KINDS.map((k) => ({ k, v: ((time[k] || 0) / total) * 100 }));
  let left = 100;
  for (const r of raw) {
    out[r.k] = Math.floor(r.v);
    left -= out[r.k];
  }
  for (const r of [...raw].sort((a, b) => (b.v % 1) - (a.v % 1)).slice(0, left)) out[r.k]++;
  return out;
}

export function isSession(v: unknown): v is MapSession {
  if (!v || typeof v !== 'object') return false;
  const s = v as Partial<MapSession>;
  return typeof s.id === 'string' && typeof s.start === 'number' && typeof s.end === 'number' && !!s.time && typeof s.time === 'object' && Array.isArray(s.maps);
}

// Old or damaged entries get the missing fields instead of breaking the tab.
export function normalizeSession(s: MapSession): MapSession {
  const time = emptyTime();
  for (const k of TIME_KINDS) time[k] = Number(s.time[k]) || 0;
  return {
    ...s,
    character: typeof s.character === 'string' ? s.character : '',
    level: typeof s.level === 'number' ? s.level : null,
    levels: Number(s.levels) || 0,
    deaths: Number(s.deaths) || 0,
    time,
    maps: s.maps
      .filter((m) => !!m && typeof m.mapId === 'string' && typeof m.secs === 'number')
      .map((m) => ({ ...m, level: Number(m.level) || 0, at: Number(m.at) || 0, deaths: Number(m.deaths) || 0 })),
  };
}

// "3h 28m", "4m 12s", "40s": the same letters in both languages.
export function formatDuration(total: number): string {
  const s = Math.max(0, Math.round(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}

export function csvLine(cells: readonly (string | number)[]): string {
  return cells.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';');
}
