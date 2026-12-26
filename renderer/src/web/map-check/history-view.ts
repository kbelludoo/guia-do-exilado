// Pure helpers of the Map history and Sessions screens.
import type { I18n } from '../i18n/i18n';
import { CHART_H, sparkPoints } from '../patrimony/patrimony-view';
import type { AtlasMap, MapRun } from './map-tracker.service';

export type RunLike = Pick<MapRun, 'level' | 'at' | 'secs' | 'deaths'>;

export interface RunStats {
  count: number;
  avg: number;
  best: number;
  deathRuns: number;
  topLevel: number;
}

export interface MapRow extends RunStats {
  map: AtlasMap;
  last: number;
}

export interface LevelChip {
  id: string;
  min: number;
  max: number;
  count: number;
}

export interface RunChart {
  points: string;
  // Percent of the chart box.
  deaths: { x: number; y: number }[];
  from: number;
  to: number;
}

export const DEAD = 'dead';
const MAX_LEVEL_CHIPS = 5;
const LEVEL_GROUP = 5;
const CHART_RUNS = 30;
const CHART_W = 400;
// Tier 1 waystones open level 65 areas.
const TIER_BASE = 64;
const MAX_TIER = 16;

export function clock(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function waystoneIcon(areaLevel: number): string {
  return `icons/misc/Waystone_Tier_${Math.max(1, Math.min(MAX_TIER, areaLevel - TIER_BASE))}.png`;
}

export function finishedRuns(maps: readonly AtlasMap[], runs: readonly MapRun[]): MapRun[] {
  const known = new Set(maps.map((m) => m.id));
  return runs.filter((r) => r.secs > 0 && known.has(r.mapId));
}

export function runStats(runs: readonly RunLike[]): RunStats | null {
  if (!runs.length) return null;
  return {
    count: runs.length,
    avg: Math.round(runs.reduce((a, r) => a + r.secs, 0) / runs.length),
    best: Math.min(...runs.map((r) => r.secs)),
    deathRuns: runs.filter((r) => r.deaths > 0).length,
    topLevel: Math.max(...runs.map((r) => r.level)),
  };
}

export function mapRows(maps: readonly AtlasMap[], runs: readonly MapRun[]): MapRow[] {
  const byMap = new Map<string, MapRun[]>();
  for (const r of runs) {
    const own = byMap.get(r.mapId);
    if (own) own.push(r);
    else byMap.set(r.mapId, [r]);
  }
  return maps
    .flatMap((map) => {
      const own = byMap.get(map.id) ?? [];
      const stats = runStats(own);
      return stats ? [{ ...stats, map, last: Math.max(...own.map((r) => r.at)) }] : [];
    })
    .sort((a, b) => b.count - a.count || b.last - a.last);
}

// One chip per level while they fit in a line, else groups of five levels.
export function levelChips(runs: readonly RunLike[]): LevelChip[] {
  const size = new Set(runs.map((r) => r.level)).size > MAX_LEVEL_CHIPS ? LEVEL_GROUP : 1;
  const counts = new Map<number, number>();
  for (const r of runs) {
    const min = Math.floor(r.level / size) * size;
    counts.set(min, (counts.get(min) ?? 0) + 1);
  }
  return [...counts].map(([min, count]) => ({ id: `${min}-${min + size - 1}`, min, max: min + size - 1, count })).sort((a, b) => b.min - a.min);
}

export function filterRuns<T extends RunLike>(runs: readonly T[], filter: string): T[] {
  if (!filter) return [...runs];
  if (filter === DEAD) return runs.filter((r) => r.deaths > 0);
  const [min, max] = filter.split('-').map(Number);
  return runs.filter((r) => r.level >= min && r.level <= max);
}

// A filter that another map does not have falls back to all.
export function activeFilter(filter: string, runs: readonly RunLike[]): string {
  if (filter === DEAD) return runs.some((r) => r.deaths > 0) ? filter : '';
  return levelChips(runs).some((c) => c.id === filter) ? filter : '';
}

export function lastVsAvg(runs: readonly RunLike[]): number | null {
  const stats = runStats(runs);
  return stats && stats.count > 1 ? runs[runs.length - 1].secs - stats.avg : null;
}

export function runChart(runs: readonly RunLike[]): RunChart | null {
  const shown = runs.slice(-CHART_RUNS);
  const points = sparkPoints(shown.map((r) => r.secs));
  if (!points) return null;
  const at = points.split(' ').map((p) => p.split(',').map(Number));
  return {
    points,
    deaths: at.filter((_, i) => shown[i].deaths > 0).map(([x, y]) => ({ x: (x / CHART_W) * 100, y: (y / CHART_H) * 100 })),
    from: shown[0].at,
    to: shown[shown.length - 1].at,
  };
}

// Against the last older session that had maps (the list is newest first).
export function perHourDelta(list: readonly { perHour: number; maps: number }[], index: number): number | null {
  const cur = list[index];
  const prev = list.slice(index + 1).find((s) => s.maps > 0);
  if (!cur?.maps || !prev) return null;
  return Math.round((cur.perHour - prev.perHour) * 10) / 10;
}

export function dayOf(ms: number, now: number): 'today' | 'yesterday' | null {
  const n = new Date(now);
  const day = new Date(ms).toDateString();
  if (day === n.toDateString()) return 'today';
  return day === new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).toDateString() ? 'yesterday' : null;
}

// Building a formatter is slow, and the open session redraws its list every second.
const formats = new Map<string, { day: Intl.DateTimeFormat; hour: Intl.DateTimeFormat }>();
function formatsOf(locale: string): { day: Intl.DateTimeFormat; hour: Intl.DateTimeFormat } {
  const saved = formats.get(locale);
  if (saved) return saved;
  const made = {
    day: new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }),
    hour: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
  };
  formats.set(locale, made);
  return made;
}

export function dayLabel(i18n: I18n, ms: number): string {
  const day = dayOf(ms, Date.now());
  return day ? i18n.t('hist.' + day) : formatsOf(i18n.locale()).day.format(ms);
}

export function hourLabel(i18n: I18n, ms: number): string {
  return formatsOf(i18n.locale()).hour.format(ms);
}

export function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
