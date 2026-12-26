import { Injectable, computed, inject, signal } from '@angular/core';
import { NEW_LEVEL } from '../background/character-pick';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { LogWatcherService } from '../background/log-watcher.service';
import type { GuideProgress, LogAreaEvent, LogLevelEvent, SavedCampaign, TimerProgress } from '../background/models';
import { MAP_LEVEL, type SessionArea, fitsCampaign } from './campaign-fit';
import { GuideEngine } from './guide-engine.service';
import { PersistedStateService } from './persisted-state.service';
import { type PlayTime, TimerService } from './timer.service';

const MAX_CHARACTERS = 20;
// A party member that took over by mistake is soon replaced; one that goes on leveling is the player's.
const LEVELS_TO_TRUST = 3;

export interface CampaignCharacter {
  name: string;
  className: string;
  level: number | null;
}

// Who the campaign on screen belongs to: assumed to be the last one, chosen by hand, confirmed by a level-up,
// or only looked at while another one is playing.
type Trust = 'guess' | 'picked' | 'sure' | 'look';

// The one that left the screen in this session, as it was.
interface Parked {
  name: string;
  guide: GuideProgress;
  timer: TimerProgress;
  time: PlayTime;
  areas: number;
  trust: Trust;
  kept: boolean;
  // The saved copy from before the session.
  before?: SavedCampaign;
}

// Each character keeps its own campaign (guide step and timer). Only a level-up names the character in the log, so the
// saved copy of the owner stays untouched during the session and is only replaced when it ends (next login).
@Injectable({ providedIn: 'root' })
export class CampaignCharactersService {
  private log = inject(LogWatcherService);
  private data = inject(DataService);
  private cfg = inject(ConfigService);
  private guide = inject(GuideEngine);
  private timer = inject(TimerService);
  private state = inject(PersistedStateService);

  readonly owner = signal('');
  private readonly saved = signal<Record<string, SavedCampaign>>({});

  private trust: Trust = 'guess';
  private parked: Parked | null = null;
  // Unknown and already past the first levels: maybe a party member.
  private doubtful = false;
  // Who comes back at the next login, when the one on screen is a guest.
  private home = '';
  private levels = 0;
  private areas: SessionArea[] = [];
  private opened = false;
  private startedAt = 0;
  private startStep: string | null = null;

  readonly list = computed<CampaignCharacter[]>(() => {
    const owner = this.owner();
    const all = this.saved();
    const names = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    const live = this.log.character() === owner;
    return [...(owner ? [owner] : []), ...names.filter((n) => n !== owner && (!all[n].guest || n === this.parked?.name))].slice(0, MAX_CHARACTERS).map((name) => ({
      name,
      className: (name === owner && live && this.log.className()) || all[name]?.className || '',
      level: (name === owner && live ? this.log.level() : null) ?? all[name]?.level ?? null,
    }));
  });

  init(): void {
    const st = this.state.get();
    this.saved.set(st.characters);
    this.owner.set(st.owner || this.log.character() || st.timer.run?.character || '');
    const owner = this.owner();
    const own = this.saved()[owner];
    if (owner && (!st.unsure || !own)) this.store();
    else if (own) this.restore(own);
    if (owner && this.log.character() !== owner) this.log.show({ character: owner, className: own?.className ?? '', level: own?.level ?? null }, false);
    this.log.rankOf = (name) => (this.saved()[name] ? this.saved()[name].seen + 1 : 0);
    this.log.ownLevel$.subscribe((ev) => this.onLevel(ev));
    this.log.login$.subscribe(() => this.onLogin());
    this.log.area$.subscribe((ev) => this.onArea(ev));
    // Opening the app is a new session: anyone may have played while it was closed.
    this.beginSession(true);
    this.persist();
  }

  // The player says who is playing; the log can still tell otherwise later.
  choose(name: string): void {
    const c = this.saved()[name];
    if (!c || name === this.owner()) return;
    // The session so far was this character's, unless the owner is known to be playing or the areas say otherwise.
    const mine = this.trust !== 'look' && (this.trust !== 'sure' || this.doubtful) && this.fits(name);
    if (this.trust === 'look') this.store();
    if (this.parked?.name === name && (this.trust !== 'sure' || mine)) return this.resume(this.parked);
    const playing = this.trust === 'sure' ? this.owner() : this.trust === 'look' && this.parked?.trust === 'sure' ? this.parked.name : '';
    if (this.trust !== 'look') {
      const keeps = this.keeps();
      const kept = this.trust === 'sure' || (keeps && (!mine || !this.areas.length));
      if (keeps && !kept && this.guide.movedByHandSince(this.startedAt)) this.patch(this.owner(), { guide: this.guide.snapshot() });
      this.parked = this.park(kept);
      if (kept) this.store();
    }
    this.home = '';
    this.owner.set(name);
    this.freeze(!mine);
    this.guide.takeOver(c.guide, mine ? (c.level ?? 0) : null);
    this.timer.takeOver(name, c.timer, mine ? this.timer.sessionTime() : null, null);
    this.trust = mine ? 'picked' : 'look';
    this.log.follow({ character: name, className: c.className, level: c.level }, { leveled: false, playing: mine ? '' : playing });
    this.persist();
  }

  // Back to the one that was on screen before, with what was played meanwhile.
  private resume(p: Parked): void {
    const c = this.saved()[p.name];
    this.home = '';
    this.freeze(false);
    this.owner.set(p.name);
    this.guide.takeOver(p.guide, this.areas.length > p.areas ? (c?.level ?? 0) : null);
    this.timer.takeOver(p.name, p.timer, this.timeSince(p), null);
    this.trust = p.trust === 'sure' ? 'sure' : 'picked';
    this.parked = null;
    this.log.follow({ character: p.name, className: c?.className ?? '', level: c?.level ?? null }, { leveled: p.trust === 'sure', playing: '' });
    this.persist();
  }

  private onLogin(): void {
    this.endSession();
    if (this.home) this.goHome();
    this.beginSession(false);
    this.persist();
  }

  private goHome(): void {
    const c = this.saved()[this.home];
    this.owner.set(this.home);
    this.home = '';
    if (!c) return;
    this.restore(c);
    this.log.show({ character: this.owner(), className: c.className, level: c.level });
  }

  // Past the campaign there is nothing to follow, and most names seen for the first time are from the party.
  private isGuest(ev: LogLevelEvent, old: SavedCampaign | undefined): boolean {
    if (this.cfg.config().log.character?.trim()) return false;
    const firstTime = !old || (!!old.guest && old.at > this.startedAt);
    return firstTime && (ev.level >= MAP_LEVEL || (this.areas.at(-1)?.level ?? 0) >= MAP_LEVEL);
  }

  private onArea(ev: LogAreaEvent): void {
    if (this.areas.at(-1)?.id === ev.areaId) return;
    this.areas = [...this.areas, { id: ev.areaId, level: ev.areaLevel, act: this.data.actOf(ev.areaId) }];
    this.persist(false);
  }

  private onLevel(ev: LogLevelEvent): void {
    const name = ev.character;
    if (ev.initial) {
      if (name !== this.owner()) {
        this.endSession();
        this.beginSession(this.opened && !this.areas.length);
        this.switchTo(ev);
      }
      if (!this.saved()[name]) this.store();
      return this.persist();
    }
    if (name !== this.owner()) this.switchTo(ev);
    else if (this.trust === 'look') this.claim(ev);
    else if (this.trust !== 'sure') this.confirm(ev);
    this.count(name, this.trust === 'picked' || this.trust === 'look');
    if (this.levels >= LEVELS_TO_TRUST) this.doubtful = false;
    this.trust = 'sure';
    this.persist();
  }

  // Chosen by hand and confirmed by the log: from now on it is the best known one.
  private count(name: string, chosen: boolean): void {
    if (!this.saved()[name]) {
      this.levels++;
      return;
    }
    const top = chosen ? Math.max(...Object.values(this.saved()).map((c) => c.seen)) : 0;
    this.patch(name, { seen: Math.max(top, this.saved()[name].seen) + 1 });
  }

  // A step lost to a look at another character comes back.
  private confirm(ev: LogLevelEvent): void {
    const own = this.saved()[this.owner()];
    const recreated = own?.level != null && ev.level < own.level;
    if (own && !recreated && !this.guide.movedByHandSince(this.startedAt) && this.guide.isBehind(own.guide)) this.guide.takeOver(own.guide, ev.level);
  }

  // The one being looked at was the one playing.
  private claim(ev: LogLevelEvent): void {
    this.store();
    const own = this.saved()[this.owner()];
    this.freeze(false);
    this.guide.takeOver(own.guide, ev.level);
    this.timer.takeOver(this.owner(), own.timer, this.timer.sessionTime(), ev);
    // The session was never the other one's.
    if (this.parked?.before && this.parked.trust !== 'sure') this.patch(this.parked.name, this.parked.before);
    this.parked = null;
  }

  // What was played since the session began goes along; the previous owner keeps its saved copy.
  private switchTo(ev: LogLevelEvent): void {
    const name = ev.character;
    const from = this.owner();
    const back = this.parked?.name === name ? this.parked : null;
    const old: SavedCampaign | undefined = this.saved()[name];
    const recreated = !ev.initial && old?.level != null && ev.level < old.level;
    const c = recreated ? undefined : old;
    if (this.trust === 'look') this.store();
    this.home = this.isGuest(ev, old) ? this.home || (this.saved()[from] ? from : '') : '';
    if (back) this.parked = null;
    else if (this.trust !== 'look') this.parked = from ? this.park(false) : null;
    // Two that level in the same session are never both the player's.
    if (this.trust === 'sure' && this.saved()[from]) this.patch(from, { seen: 0 });
    this.freeze(false);
    if (recreated) this.timer.archive(old.timer.run);
    const moved = this.startStep !== this.guide.snapshot().stepId;
    const guide = back?.guide ?? c?.guide;
    if (from && (guide || !moved)) this.guide.takeOver(guide ?? null, ev.level);
    if (from || c) this.timer.takeOver(name, back?.timer ?? c?.timer ?? null, back ? this.timeSince(back) : this.timer.sessionTime(), ev);
    this.owner.set(name);
    this.doubtful = !old && ev.level > NEW_LEVEL;
    this.levels = 0;
    this.confirm(ev);
  }

  private beginSession(opened: boolean): void {
    this.freeze(false);
    this.timer.beginSession();
    this.trust = 'guess';
    this.parked = null;
    this.doubtful = false;
    this.levels = 0;
    this.areas = [];
    this.opened = opened;
    this.startedAt = Date.now();
    this.startStep = this.guide.snapshot().stepId;
  }

  private endSession(): void {
    const own = this.saved()[this.owner()];
    if (this.keeps()) this.store();
    else if (own) this.restore(own);
    this.saved.set(this.withParkedTime());
  }

  // While another one is on screen, the time of the one playing goes on.
  private withParkedTime(): Record<string, SavedCampaign> {
    const all = this.saved();
    const p = this.parked;
    if (this.trust !== 'look' || !p?.kept || !all[p.name]) return all;
    return { ...all, [p.name]: { ...all[p.name], timer: this.timer.plus(p.timer, this.timeSince(p)) } };
  }

  // Whether what is on screen belongs to the owner.
  private keeps(): boolean {
    const own = this.saved()[this.owner()];
    if (!own || this.trust !== 'guess') return true;
    return this.fits(this.owner(), false) && (this.guide.movedByHandSince(this.startedAt) || !this.guide.isBehind(own.guide));
  }

  private fits(name: string, mayBeAhead = this.opened): boolean {
    const { guide, timer } = this.saved()[name];
    const steps = this.data.allSteps();
    let act = steps.find((s) => s.id === guide.stepId)?.act;
    if (!act) return true;
    // The step only follows the player with auto-advance on; the timer knows the act either way.
    if (!this.cfg.config().guide.autoAdvance) {
      if (!timer.run) return true;
      act = Math.max(act, timer.currentAct);
    }
    return fitsCampaign(this.areas, { act, lastAct: steps[steps.length - 1].act, finished: !!guide.finished, mayBeAhead });
  }

  // While another one plays, its areas and time stay out of the campaign on screen.
  private freeze(on: boolean): void {
    this.guide.frozen = on;
    this.timer.frozen = on;
  }

  private park(kept: boolean): Parked {
    return { name: this.owner(), guide: this.guide.snapshot(), timer: this.timer.snapshot(), time: this.timer.sessionTime(), areas: this.areas.length, trust: this.trust, kept, before: this.saved()[this.owner()] };
  }

  private timeSince(p: Parked): PlayTime {
    const now = this.timer.sessionTime();
    return { secs: now.secs - p.time.secs, deaths: now.deaths - p.time.deaths };
  }

  private restore(c: SavedCampaign): void {
    this.guide.takeOver(c.guide, null);
    this.timer.takeOver(this.owner(), c.timer, null, null);
  }

  private patch(name: string, change: Partial<SavedCampaign>): void {
    this.saved.update((all) => (all[name] ? { ...all, [name]: { ...all[name], ...change } } : all));
  }

  private store(): void {
    const name = this.owner();
    if (!name) return;
    const all = Object.entries({ ...this.saved(), [name]: this.copy() }).sort(([, a], [, b]) => Number(!!a.guest) - Number(!!b.guest) || b.at - a.at);
    this.saved.set(Object.fromEntries(all.slice(0, MAX_CHARACTERS)));
    this.levels = 0;
  }

  // What is on screen, as it is saved.
  private copy(): SavedCampaign {
    const old = this.saved()[this.owner()];
    const live = this.log.character() === this.owner();
    return {
      guide: this.guide.snapshot(),
      timer: this.timer.snapshot(),
      className: (live && this.log.className()) || old?.className || '',
      level: (live ? this.log.level() : null) ?? old?.level ?? null,
      seen: this.home ? 1 : (old?.seen ?? 0) + this.levels,
      at: Date.now(),
      ...(this.home && { guest: true as const }),
    };
  }

  private persist(now = true): void {
    this.state.update((s) => {
      s.owner = this.home || this.owner();
      s.unsure = !!this.home || !this.keeps();
      // A guest is only in memory until the session ends; without the copy it would be new again after closing the app.
      s.characters = this.home && this.trust === 'sure' ? { ...this.withParkedTime(), [this.owner()]: this.copy() } : this.withParkedTime();
    }, now);
  }
}
