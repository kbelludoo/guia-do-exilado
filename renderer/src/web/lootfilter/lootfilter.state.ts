// Files and the game are handled in the main process (main/src/lootfilter/); this only shows and asks.
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import {
  bridge,
  type ExiladoLootfilterApi,
  type LootfilterError,
  type LootfilterIntent,
  type LootfilterReply,
  type LootfilterSound,
  type LootfilterSoundPick,
  type LootfilterStatus,
  type LootfilterStyle,
  type LootfilterTier,
  type LootfilterView,
} from '../background/bridge';
import { DataService } from '../background/data.service';
import { plainText as fold } from '../background/plain-text';
import { I18n } from '../i18n/i18n';
import { LootfilterNoticeService } from './lootfilter-notice.service';
import { LootfilterIconsService } from './lootfilter-icons.service';
import { fitsTier, holderFor, knownItems, takesItem } from './lootfilter-items';
import { LootfilterPlaceStore } from './lootfilter-place.store';
import { FilterGroup, buildGroups, groupLabelKey, subLabelKey } from './lootfilter-groups';
import { Words, tierDetails, tierWords } from './lootfilter-names';
import { tierId, tierName } from './lootfilter-text';

export type FilterScreen = 'adjust' | 'changes' | 'author' | 'help';
export type TierShow = 'all' | 'shown' | 'hidden';

const TOAST_MS = 5000;
const MIN_QUERY = 2;
const MAX_HITS = 80;
const SOUNDS_GAP_MS = 2000;
// The game's 300 is loud; the preview stays below the app's other sounds.
const PREVIEW_GAIN = 0.6;
const VOLUME_MAX = 300;

interface LookSlot {
  key: string;
  intents: LootfilterIntent[];
  saved: Promise<boolean>;
}

const lookKey = (intents: LootfilterIntent[]): string =>
  intents.map((i) => `${i.type}|${i.target.type}|${i.target.tier}|${i.type === 'set-action' ? i.action : ''}`).join(';');

export interface BaseHit {
  base: string;
  tier: LootfilterTier;
}

const isError = <T>(r: LootfilterReply<T> | undefined): r is { error: LootfilterError } =>
  !r || (typeof r === 'object' && 'error' in r);

@Injectable()
export class LootfilterState {
  private i18n = inject(I18n);
  private notice = inject(LootfilterNoticeService);
  private data = inject(DataService);
  readonly icons = inject(LootfilterIconsService);
  api: ExiladoLootfilterApi = bridge.lootfilter;

  readonly status = signal<LootfilterStatus | null>(null);
  readonly view = signal<LootfilterView | null>(null);
  readonly error = signal<LootfilterError | ''>('');
  readonly busy = signal(false);
  readonly loaded = signal(false);
  readonly screen = signal<FilterScreen>('adjust');
  // The open category.
  readonly open = inject(LootfilterPlaceStore).open;
  readonly show = signal<TierShow>('all');
  readonly query = signal('');
  readonly toast = signal('');
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  readonly sounds = signal<{ game: boolean; custom: string[] }>({ game: false, custom: [] });
  private soundsAt = 0;
  private lookQueue: Promise<unknown> = Promise.resolve();
  private readonly soundUrls = new Map<string, Promise<string>>();
  private previewSeq = 0;
  private playing: HTMLAudioElement | null = null;

  readonly groups = computed(() => {
    const v = this.view();
    return v ? buildGroups(v) : [];
  });

  readonly current = computed(() => this.groups().find((g) => g.id === this.open()) ?? null);

  private readonly byType = computed(() => {
    const map = new Map<string, LootfilterTier[]>();
    for (const g of this.groups()) for (const t of g.tiers) map.set(t.type, [...(map.get(t.type) ?? []), t]);
    return map;
  });

  readonly searching = computed(() => this.query().trim().length >= MIN_QUERY);

  // The filter itself always uses the English name.
  displayName(base: string): string {
    return this.data.gameName(base);
  }

  // One more than shown, to know there are more.
  private readonly hits = computed<BaseHit[]>(() => {
    if (!this.searching()) return [];
    const q = fold(this.query().trim());
    const hits: BaseHit[] = [];
    scan: for (const g of this.groups())
      for (const tier of g.tiers)
        for (const base of tier.bases) {
          if (!fold(base).includes(q) && !fold(this.data.ptName(base) ?? '').includes(q)) continue;
          hits.push({ base, tier });
          if (hits.length > MAX_HITS) break scan;
        }
    return hits;
  });

  readonly shownHits = computed(() => this.hits().slice(0, MAX_HITS));
  readonly hitsCapped = computed(() => this.hits().length > MAX_HITS);

  readonly unresolved = computed(() => new Map((this.view()?.unresolved ?? []).map((u) => [u.index, u.reason])));

  findTier(type: string, tier: string): LootfilterTier | null {
    return this.byType().get(type)?.find((t) => t.tier === tier) ?? null;
  }

  // Set to have the list open and scroll to a tier.
  readonly reveal = signal('');

  revealTier(tier: LootfilterTier): void {
    const group = this.groups().find((g) => g.tiers.some((t) => tierId(t) === tierId(tier)));
    if (!group) return;
    this.query.set('');
    this.show.set('all');
    this.screen.set('adjust');
    this.open.set(group.id);
    this.reveal.set(tierId(tier));
  }

  private readonly labels = computed(() => {
    const words = (w: Words) => this.i18n.t(w.key, w.params);
    const all = this.groups()
      .flatMap((g) => g.tiers)
      .map((t) => {
        const w = tierWords(t);
        return { id: tierId(t), code: t.tier, place: this.placeLabel(t.type), name: w ? words(w) : tierName(t.type, t.tier), detail: tierDetails(t).map(words) };
      });
    const repeated = (key: (l: (typeof all)[number]) => string) => {
      const count = new Map<string, number>();
      for (const l of all) count.set(key(l), (count.get(key(l)) ?? 0) + 1);
      return (l: (typeof all)[number]) => (count.get(key(l)) ?? 0) > 1;
    };
    const sameName = repeated((l) => JSON.stringify([l.place, l.name]));
    const sameRow = repeated((l) => JSON.stringify([l.place, l.name, l.detail]));
    return new Map(
      all.map((l) => {
        // Rules equal in everything the app can say: only the code of the filter tells them apart.
        const detail = (sameRow(l) ? [...l.detail, l.code] : l.detail).join(' · ');
        return [l.id, { name: l.name, detail, full: sameName(l) && detail ? `${l.name} · ${detail}` : l.name }];
      }),
    );
  });

  nameOf(tier: LootfilterTier): string {
    return this.labels().get(tierId(tier))?.name ?? tier.tier;
  }

  detailOf(tier: LootfilterTier): string {
    return this.labels().get(tierId(tier))?.detail ?? '';
  }

  // With the detail when another tier of the same place has the same name.
  fullNameOf(tier: LootfilterTier): string {
    return this.labels().get(tierId(tier))?.full ?? tier.tier;
  }

  placeLabel(type: string): string {
    const sub = subLabelKey(type);
    return [groupLabelKey(type), sub].filter(Boolean).map((k) => this.i18n.t(k)).join(' › ');
  }

  // A tier the new version of the filter no longer has keeps its own name.
  tierLabel(type: string, tier: string): string {
    const found = this.findTier(type, tier);
    return `${this.placeLabel(type)} › ${found ? this.fullNameOf(found) : tierName(type, tier)}`;
  }

  moveTargets(tier: LootfilterTier, base: string): LootfilterTier[] {
    return (this.byType().get(tier.type) ?? []).filter((t) => takesItem(t, tier, base));
  }

  setVisibility(tier: LootfilterTier, visibility: 'Show' | 'Hide'): Promise<boolean> {
    return this.edit({ type: 'set-visibility', target: { type: tier.type, tier: tier.tier }, visibility });
  }

  turnOn(tier: LootfilterTier): Promise<boolean> {
    return this.edit({ type: 'set-enabled', target: { type: tier.type, tier: tier.tier }, enabled: true });
  }

  // false when nothing moved (cancelled, busy or refused).
  moveBase(from: LootfilterTier, base: string, targetId: string | number | null): Promise<boolean> {
    const target = this.moveTargets(from, base).find((t) => tierId(t) === targetId);
    if (!target || !this.lastBaseOk(from)) return Promise.resolve(false);
    return this.edit({ type: 'move-base', target: { type: target.type, tier: target.tier }, from: from.tier, base });
  }

  removeBase(tier: LootfilterTier, base: string): Promise<boolean> {
    if (!this.lastBaseOk(tier)) return Promise.resolve(false);
    return this.edit({ type: 'remove-base', target: { type: tier.type, tier: tier.tier }, base });
  }

  setSound(tier: LootfilterTier, sound: LootfilterSound | null): Promise<boolean> {
    return this.setLook([{ type: 'set-sound', target: { type: tier.type, tier: tier.tier }, sound }]);
  }

  // Queued so a control released while the previous one saves is not lost; true when the filter took the change.
  setLook(intents: LootfilterIntent[]): Promise<boolean> {
    const key = lookKey(intents);
    // Arrow keys on a slider fire once per step: a waiting save of the same setting just takes the newer value.
    const waiting = this.waitingLook;
    if (waiting && waiting.key === key) {
      waiting.intents = intents;
      return waiting.saved;
    }
    const slot: LookSlot = { key, intents, saved: Promise.resolve(false) };
    slot.saved = this.lookQueue.then(async () => {
      if (this.waitingLook === slot) this.waitingLook = null;
      if (!slot.intents.length || this.busy()) return false;
      this.savingLook.set(true);
      try {
        await this.change(() => this.api.edit(slot.intents));
      } finally {
        this.savingLook.set(false);
      }
      return !this.error();
    });
    this.waitingLook = slot;
    this.lookQueue = slot.saved.catch(() => false);
    return slot.saved;
  }
  private waitingLook: LookSlot | null = null;

  // The appearance controls stay usable while one of their own changes is saving (the next one queues).
  readonly savingLook = signal(false);

  // Kept only inside the app, not in the Windows clipboard.
  readonly lookClipboard = signal<LootfilterStyle | null>(null);

  copyLook(tier: LootfilterTier): void {
    this.lookClipboard.set(tier.style);
    this.say(this.i18n.t('lf.look.copied'));
  }

  resetLook(tier: LootfilterTier): Promise<boolean> {
    return this.change(() => this.api.resetLook({ type: tier.type, tier: tier.tier }));
  }

  // Read again when a tier opens, so a sound file the player just dropped in the folder shows up.
  async loadSounds(): Promise<void> {
    if (Date.now() - this.soundsAt < SOUNDS_GAP_MS) return;
    this.soundsAt = Date.now();
    // A file the player replaced must not keep playing the old cached copy.
    for (const [key, url] of this.soundUrls)
      if (key.startsWith('c')) {
        void url.then((u) => u && URL.revokeObjectURL(u));
        this.soundUrls.delete(key);
      }
    const r = await this.api.sounds();
    if (!isError(r)) this.sounds.set(r);
  }

  // Never kept on disk: the game's sounds are read from the installed game each time the tab is opened.
  async preview(pick: LootfilterSoundPick, volume: number): Promise<void> {
    const seq = ++this.previewSeq;
    const key = pick.kind === 'game' ? `g${pick.id}` : `c${pick.file}`;
    let url = this.soundUrls.get(key);
    if (!url) {
      url = this.fetchSound(pick);
      this.soundUrls.set(key, url);
    }
    const src = await url;
    if (!src) {
      this.soundUrls.delete(key);
      return;
    }
    // A slow first read must not cut off a sound picked after it.
    if (seq !== this.previewSeq) return;
    this.playing?.pause();
    const audio = new Audio(src);
    audio.volume = Math.max(0, Math.min(1, (volume / VOLUME_MAX) * PREVIEW_GAIN));
    this.playing = audio;
    audio.play().catch((err: unknown) => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) this.say(this.i18n.t('lf.err.sound-failed'));
    });
  }

  private async fetchSound(pick: LootfilterSoundPick): Promise<string> {
    const r = await this.api.sound(pick);
    if (isError(r)) {
      this.say(this.i18n.t('lf.err.' + (r ? r.error : 'unexpected')));
      return '';
    }
    return URL.createObjectURL(new Blob([r.data as BlobPart], { type: r.mime }));
  }

  readonly dragging = signal<{ base: string; from: LootfilterTier } | null>(null);

  readonly dropTargets = computed(() => {
    const d = this.dragging();
    return new Set(d ? this.moveTargets(d.from, d.base).map(tierId) : []);
  });

  canDrop(tier: LootfilterTier): boolean {
    return this.dropTargets().has(tierId(tier));
  }

  async dropOn(tier: LootfilterTier): Promise<void> {
    const d = this.dragging();
    // Checked before the drag ends: the accepted tiers come from the dragged item.
    const accepted = !!d && this.canDrop(tier);
    this.dragging.set(null);
    if (!d || !accepted) return;
    await this.moveBase(d.from, d.base, tierId(tier));
  }

  readonly groupChanges = computed(() => {
    const counts = new Map<string, number>();
    const groupOfType = new Map<string, string>();
    for (const g of this.groups()) for (const t of g.types) groupOfType.set(t, g.id);
    for (const i of this.view()?.intents ?? []) {
      const g = groupOfType.get(i.target.type);
      if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return counts;
  });

  async resetGroup(group: FilterGroup): Promise<void> {
    if (!confirm(this.i18n.t('lf.resetGroupConfirm'))) return;
    await this.change(() => this.api.reset(group.types));
  }

  // Only known names can be added: a typo would break the filter in the game.
  private readonly knownBases = computed(() => {
    const byType = new Map<string, Map<string, string>>();
    for (const [type, bases] of knownItems([...this.byType().values()].flat(), this.view()?.intents ?? [])) {
      const map = new Map<string, string>();
      for (const b of bases) {
        map.set(fold(b).trim(), b);
        const pt = this.data.ptName(b);
        if (pt) map.set(fold(pt), b);
      }
      byType.set(type, map);
    }
    return byType;
  });

  private readonly namesByType = computed(() => {
    const collator = new Intl.Collator('en', { sensitivity: 'base' });
    return new Map(
      [...this.knownBases()].map(([type, map]) => [type, [...new Set(map.values())].map((b) => this.displayName(b)).sort(collator.compare)]),
    );
  });

  baseNamesFor(tier: LootfilterTier): string[] {
    return (this.namesByType().get(tier.type) ?? []).filter((n) => fitsTier(tier, n));
  }

  knownBase(tier: LootfilterTier, name: string): string {
    const base = this.knownBases().get(tier.type)?.get(fold(name.trim())) ?? '';
    return fitsTier(tier, base) ? base : '';
  }

  // Never listed twice: one already in another tier is moved instead.
  // false when refused: the typed name stays in the box.
  async addBase(tier: LootfilterTier, name: string): Promise<boolean> {
    const base = this.knownBase(tier, name);
    if (!base || tier.bases.includes(base)) return true;
    const holder = holderFor(tier, base, this.byType().get(tier.type) ?? [], this.view()?.intents ?? []);
    // A tier the app cannot edit keeps the item: a move would never apply.
    if (holder && !holder.editable) {
      this.say(this.i18n.t('lf.addLocked'));
      return false;
    }
    if (holder) return this.moveBase(holder, base, tierId(tier));
    return this.edit({ type: 'add-base', target: { type: tier.type, tier: tier.tier }, base });
  }

  // An empty list would catch every item, so taking the last one switches the tier off (asked first).
  private lastBaseOk(tier: LootfilterTier): boolean {
    return tier.bases.length > 1 || confirm(this.i18n.t('lf.lastBaseConfirm'));
  }

  constructor() {
    const unsub = bridge.lootfilter.onUpdate((s) => {
      if (s?.updateAvailable !== this.status()?.updateAvailable && this.loaded()) void this.refresh();
    });
    inject(DestroyRef).onDestroy(() => {
      unsub();
      this.playing?.pause();
      for (const url of this.soundUrls.values()) void url.then((u) => u && URL.revokeObjectURL(u));
    });
  }

  async start(): Promise<void> {
    void this.icons.load();
    await this.refresh();
    this.loaded.set(true);
  }

  async refresh(): Promise<void> {
    await this.run(async () => {
      const status = await this.api.status();
      if (isError(status)) return this.fail(status);
      this.setStatus(status);
      if (status.active) await this.loadView();
      else this.view.set(null);
    });
  }

  async pickFolder(): Promise<void> {
    await this.run(async () => {
      const status = await this.api.pickFolder();
      if (isError(status)) return this.fail(status);
      this.setStatus(status);
      this.error.set('');
      if (status.active) await this.loadView();
    });
  }

  async select(file: string): Promise<void> {
    await this.run(async () => {
      const status = await this.api.select(file);
      if (isError(status)) return this.fail(status);
      this.setStatus(status);
      this.open.set('');
      this.query.set('');
      this.screen.set('adjust');
      // Never the tiers of the previous filter under the name of the new one.
      this.view.set(null);
      await this.loadView();
    });
  }

  edit(intent: LootfilterIntent): Promise<boolean> {
    return this.change(() => this.api.edit(intent));
  }

  undo(index: number): Promise<boolean> {
    return this.change(() => this.api.undo(index));
  }

  async resetAll(): Promise<void> {
    if (!confirm(this.i18n.t('lf.resetConfirm'))) return;
    await this.change(() => this.api.reset());
  }

  // One chat message.
  async apply(): Promise<void> {
    await this.run(async () => {
      const r = await this.api.apply();
      if (isError(r)) return this.fail(r);
      const msg = this.i18n.t(r.sent ? 'lf.applied' : 'lf.saved', { command: r.command });
      this.say(r.unresolved ? `${msg} ${this.i18n.t('lf.appliedUnresolved', { n: r.unresolved })}` : msg);
      await this.refreshStatus();
    });
  }

  // One chat message.
  async fetchUpdate(): Promise<void> {
    await this.run(async () => {
      const r = await this.api.fetchUpdate();
      if (isError(r)) return this.fail(r);
      this.say(this.i18n.t(r.sent ? 'lf.fetchSent' : r.wait ? 'lf.fetchWait' : 'lf.fetchNotSent', { command: r.command }));
    });
  }

  private setStatus(status: LootfilterStatus): void {
    this.status.set(status);
    this.notice.set(status.updateAvailable);
  }

  private async loadView(): Promise<void> {
    const view = await this.api.view();
    if (isError(view)) return this.fail(view);
    this.view.set(view);
    if (!this.current()) this.open.set(this.groups()[0]?.id ?? '');
  }

  private async refreshStatus(): Promise<void> {
    const status = await this.api.status();
    if (!isError(status)) this.setStatus(status);
  }

  // true when the filter took the change.
  private async change(call: () => Promise<LootfilterReply<LootfilterView>>): Promise<boolean> {
    let ok = false;
    await this.run(async () => {
      const view = await call();
      if (isError(view)) return this.fail(view);
      this.view.set(view);
      ok = true;
      await this.refreshStatus();
    });
    return ok;
  }

  private async run(job: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await job();
    } catch (err) {
      console.warn('lootfilter: unexpected', err);
      this.error.set('unexpected');
    } finally {
      this.busy.set(false);
    }
  }

  private fail(r: { error: LootfilterError } | undefined): void {
    this.error.set(r ? r.error : 'unexpected');
  }

  private say(text: string): void {
    this.toast.set(text);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(''), TOAST_MS);
  }
}
