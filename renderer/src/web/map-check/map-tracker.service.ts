import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { LogWatcherService } from '../background/log-watcher.service';
import { isInsideMap, runWithoutMapId } from './session-core';

export interface AtlasMap {
  id: string;
  name: string;
  boss: string | null;
  // Other area ids of the same map.
  aliases?: string[];
}

export interface MapRun {
  mapId: string;
  seed: string | null;
  level: number;
  at: number;
  // Sum of the trips to the same instance.
  secs: number;
  deaths: number;
}

const KEY = 'gde.maptracker.v1';
const MAX_RUNS = 2000;
/** A longer stay is not play time: closing the game inside a map logs nothing until it is opened again. */
const MAX_TRIP_SECS = 60 * 60;

export function bossLabel(b: string | null): string {
  if (!b) return '';
  return b
    .replace(/\d+$/, '')
    .split(' ')
    // Small words stay lowercase, except at the start of the name.
    .map((w, i) => (i > 0 && ['+', 'of', 'the', 'in'].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

// Only from Client.txt ("Generating level ...", "has been slain"); reads neither the screen nor the game.
@Injectable({ providedIn: 'root' })
export class MapTrackerService {
  private log = inject(LogWatcherService);

  readonly maps = signal<AtlasMap[]>([]);
  private readonly byId = computed(() => new Map(this.maps().flatMap((m) => [m.id, ...(m.aliases ?? [])].map((id) => [id, m] as const))));

  readonly runs = signal<MapRun[]>(this.load());
  readonly current = signal<AtlasMap | null>(null);

  // Runs taken out by a clear: an open session still counts them.
  readonly cleared$ = new Subject<MapRun[]>();

  private open: { run: MapRun; since: number } | null = null;
  // Last run before a clear: going back to that instance is still the same map.
  private lastCleared: MapRun | null = null;

  constructor() {
    void fetch('data/atlas-maps.json')
      .then((r) => r.json())
      .then((d: { maps: AtlasMap[] }) => {
        this.maps.set(d.maps);
        // Runs saved under an id that is now another name of the same map.
        this.runs.update((l) => l.map((r) => ({ ...r, mapId: this.byId().get(r.mapId)?.id ?? r.mapId })));
      })
      .catch(() => undefined);

    effect(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(this.runs().slice(-MAX_RUNS)));
      } catch {
        /* no space left: carries on without saving */
      }
    });

    this.log.areaEntered$.subscribe((ev) => this.onArea(ev.areaId, ev.areaLevel, ev.seed));
    this.log.death$.subscribe(() => this.onDeath());
    // Character selection (or the game opening again): the player is no longer in the map.
    this.log.login$.subscribe(() => {
      this.closeOpen();
      this.current.set(null);
    });
  }

  private load(): MapRun[] {
    try {
      const raw = localStorage.getItem(KEY);
      const list: unknown = raw ? JSON.parse(raw) : [];
      // A damaged value must not stop the Map history screen from opening.
      if (!Array.isArray(list)) return [];
      return list
        .filter((r): r is MapRun => !!r && typeof r === 'object' && typeof r.mapId === 'string' && typeof r.secs === 'number')
        .map((r) => ({ ...r, level: Number(r.level) || 0, at: Number(r.at) || 0, deaths: Number(r.deaths) || 0 }));
    } catch {
      return [];
    }
  }

  // The boss-only variant ("_noboss") counts as the same map.
  private mapKey(areaId: string): string | null {
    const special = runWithoutMapId(areaId);
    if (special) return special;
    const id = areaId.toLowerCase();
    if (!id.startsWith('map') || id.startsWith('maphideout')) return null;
    return id.slice(3).replace(/_noboss$/, '');
  }

  private onArea(areaId: string, level: number, seed: string | null): void {
    if (this.open && isInsideMap(areaId)) return;
    this.closeOpen();
    const key = this.mapKey(areaId);
    const map = key ? this.byId().get(key) : undefined;
    this.current.set(map ?? null);
    if (!map) return;
    const now = Date.now();
    // Went back to the same instance (portal): continues the previous run.
    const last = this.runs()[this.runs().length - 1];
    if (last && seed && last.seed === seed && last.mapId === map.id) {
      this.open = { run: last, since: now };
      return;
    }
    const before = this.lastCleared;
    this.lastCleared = null;
    const at = before && seed && before.seed === seed && before.mapId === map.id ? before.at : now;
    const run: MapRun = { mapId: map.id, seed, level, at, secs: 0, deaths: 0 };
    this.runs.update((l) => [...l, run]);
    this.open = { run, since: now };
  }

  // App opened with the player already in this area. False while the map list is still loading.
  resume(areaId: string, level: number, seed: string | null): boolean {
    if (!this.maps().length) return false;
    this.onArea(areaId, level, seed);
    return true;
  }

  // The session ended but the player may still be in the map: its time so far is saved and the trip goes on.
  settle(until: number): void {
    if (!this.open || until <= this.open.since) return;
    const { run, since } = this.open;
    const add = Math.round((until - since) / 1000);
    if (add > MAX_TRIP_SECS) return;
    const next = { ...run, secs: run.secs + add };
    this.replace(run, next);
    this.open = { run: next, since: since + add * 1000 };
  }

  // Game closed inside a map: the log says nothing more, so the trip ends now.
  flush(): void {
    this.closeOpen();
    this.current.set(null);
  }

  private closeOpen(): void {
    this.settle(Date.now());
    this.open = null;
  }

  private onDeath(): void {
    if (!this.open) return;
    const { run } = this.open;
    const next = { ...run, deaths: run.deaths + 1 };
    this.replace(run, next);
    this.open.run = next;
  }

  private replace(old: MapRun, next: MapRun): void {
    this.runs.update((l) => l.map((r) => (r === old ? next : r)));
  }

  // The map in progress goes on from zero, with the same start.
  clear(): void {
    const removed = this.runs();
    if (this.open) {
      const { run, since } = this.open;
      const fresh = run.secs ? { ...run, secs: 0, deaths: 0 } : run;
      this.open = { run: fresh, since };
      this.runs.set([fresh]);
    } else {
      this.lastCleared = removed[removed.length - 1] ?? null;
      this.runs.set([]);
    }
    this.cleared$.next(removed);
  }
}
