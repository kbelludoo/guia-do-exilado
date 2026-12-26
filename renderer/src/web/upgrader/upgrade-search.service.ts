import { Injectable, computed, inject, signal } from '@angular/core';
import { TRADE_SEARCH_LINK_RE } from '../background/trade-site';
import { bridge, type PobTraderSearchResult, type PobTraderSlotInfo, type TradeAuthState } from '../background/bridge';
import { DataService } from '../background/data.service';
import { PobService } from '../background/pob.service';
import { slotLabel } from '../compare/compare-text';
import { I18n } from '../i18n/i18n';
import { ItemLangService } from '../item-check/item-lang.service';
import { WaystoneTradeService } from '../map-check/waystone-trade.service';
import type { SelectOption } from '../ui/select.component';
import { screenSlot, slotKey } from './gear-slots';
import { DEFAULT_WEIGHTS, MAX_PAGES, PobUpgradeStore } from './pob-upgrade.store';

// Same limit as PoB2.
const MAX_CONSTRAINTS = 5;
const FIRST_SLOT = 'Weapon 1';

// The upgrade search as the Upgrader screens use it (item card, search tab, options). Its state is in PobUpgradeStore.
@Injectable({ providedIn: 'root' })
export class UpgradeSearchService {
  readonly maxConstraints = MAX_CONSTRAINTS;

  private readonly store = inject(PobUpgradeStore);
  readonly pob = inject(PobService);
  readonly trade = inject(WaystoneTradeService);
  private readonly data = inject(DataService);
  private readonly i18n = inject(I18n);
  private readonly lang = inject(ItemLangService);

  // Items sent from the game or the comparison: how many are being read, and the newest one.
  private incoming = 0;
  private incomingSeq = 0;
  private searchQueued = false;
  private optionsUsed = false;

  readonly auth = signal<TradeAuthState>({ loggedIn: false, account: '' });
  readonly authBusy = signal(false);
  readonly meta = this.store.meta;
  readonly slotMods = this.store.slotMods;
  readonly loadingMeta = this.store.loadingMeta;
  readonly searching = this.store.searching;
  readonly progress = this.store.progress;
  readonly error = this.store.error;

  // Memory only: the build file is never changed.
  readonly tempBaselineRaw = this.store.tempBaselineRaw;
  readonly tempBaselineLabel = this.store.tempBaselineLabel;
  readonly itemNotice = this.store.itemNotice;
  readonly detectedNotice = this.store.detectedNotice;

  readonly selectedSlot = this.store.selectedSlot;
  readonly selectedNodeId = this.store.selectedNodeId;
  readonly leagueChoice = this.store.leagueChoice;
  readonly tradeType = this.store.tradeType;
  readonly fetchPages = this.store.fetchPages;
  readonly maxPrice = this.store.maxPrice;
  readonly maxPriceType = this.store.maxPriceType;

  readonly statWeights = this.store.statWeights;
  readonly addStatKey = signal('');
  readonly minWeight = this.store.minWeight;
  readonly maxLevel = this.store.maxLevel;
  readonly minSockets = this.store.minSockets;
  readonly includeCorrupted = this.store.includeCorrupted;
  readonly includeMirrored = this.store.includeMirrored;
  readonly onlyUnique = this.store.onlyUnique;
  readonly augmentBehaviour = this.store.augmentBehaviour;
  readonly anointBehaviour = this.store.anointBehaviour;
  readonly jewelType = this.store.jewelType;

  readonly modCandidate = signal('');
  readonly modMin = signal<number | null>(null);
  readonly requiredMods = this.store.requiredMods;
  readonly blockedMods = this.store.blockedMods;
  readonly pasteUrl = this.store.pasteUrl;

  // Another slot picked, or measured against another item: its results are not these.
  private readonly resultFor = computed(() => `${this.selectedKey()}|${this.tempBaselineRaw()}`);
  readonly result = computed(() => (this.store.resultKey() === this.resultFor() ? this.store.result() : null));

  readonly league = computed(() => this.leagueChoice() || this.trade.league());

  readonly activeSlot = computed<PobTraderSlotInfo | null>(() => {
    const slots = this.meta()?.slots ?? [];
    const nid = this.selectedNodeId();
    if (nid !== null) return slots.find((s) => s.node_id === nid) ?? null;
    const name = this.selectedSlot();
    return slots.find((s) => screenSlot(s.slot_name) === name && !s.node_id) ?? null;
  });
  readonly selectedKey = computed(() => slotKey(this.selectedSlot(), this.selectedNodeId()));
  readonly canSearch = computed(() => !this.searching() && !this.loadingMeta() && !!this.activeSlot()?.supported);

  // A pasted temporary item replaces the slot's item in the search, so the option only follows the equipped unique.
  readonly slotUnique = computed(() => {
    const eq = this.activeSlot()?.equipped;
    return !this.tempBaselineRaw() && eq && /^unique$/i.test(eq.rarity) && eq.name ? eq.name : '';
  });

  readonly leagueOptions = computed<SelectOption[]>(() => {
    const cur = this.league();
    const opts = this.trade.leagues().map((l) => ({ value: l.id, label: l.text }));
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  readonly tradeTypeOptions = computed<SelectOption[]>(() =>
    (['securable', 'available', 'online', 'any'] as const).map((v) => ({ value: v, label: this.i18n.t('price.listing.' + v) })),
  );

  // Empty = the site's default (any currency).
  readonly currencyOptions = computed<SelectOption[]>(() => [
    // The trade site reads a limit without a currency as Exalted Orbs.
    { value: '', label: this.i18n.t(this.maxPrice() ? 'pob.up.anyCurrencyMax' : 'pob.up.anyCurrency') },
    ...this.trade.currencies().map((c) => ({ value: c.id, label: this.data.gameName(c.text), image: this.trade.currencyImage(c) })),
  ]);

  readonly behaviourOptions = computed<SelectOption[]>(() =>
    (['Keep', 'Copy Current', 'Remove'] as const).map((v) => ({ value: v, label: this.i18n.t('pob.up.beh.' + v.split(' ')[0].toLowerCase()) })),
  );

  readonly jewelTypeOptions = computed<SelectOption[]>(() => [
    { value: 'Base', label: this.i18n.t('pob.up.jewel.base') },
    { value: 'Radius', label: this.i18n.t('pob.up.jewel.radius') },
  ]);

  readonly statOptions = computed<SelectOption[]>(() => {
    const used = new Set(this.statWeights().map((s) => s.stat));
    return (this.meta()?.power_stats ?? []).filter((s) => !used.has(s.stat)).map((s) => ({ value: s.stat, label: this.statLabel(s.stat, s.label) }));
  });

  readonly modOptions = computed<SelectOption[]>(() =>
    this.slotMods().map((m) => ({ value: m.id, label: m.mod_type !== 'Explicit' ? `${m.text} (${this.modTypeLabel(m.mod_type)})` : m.text })),
  );

  readonly progressText = computed(() => {
    const p = this.progress();
    if (p?.stage === 'fetching') return this.i18n.t('pob.up.prog.fetching', { page: p.page ?? 1, pages: p.pages ?? 1 });
    if (p?.stage === 'evaluating') return this.i18n.t('pob.up.prog.evaluating', { n: p.count ?? 0 });
    if (p?.stage === 'searching') return this.i18n.t('pob.up.prog.searching');
    return this.i18n.t('pob.up.prog.weights');
  });

  readonly progressRatio = computed(() => {
    const p = this.progress();
    if (!p) return 0;
    if (p.stage === 'weights') return 0.08;
    if (p.stage === 'searching') return 0.2;
    if (p.stage === 'fetching') return 0.2 + 0.7 * ((p.page ?? 1) / Math.max(1, p.pages ?? 1));
    return 0.95;
  });

  slotName(s: PobTraderSlotInfo | null): string {
    return s ? slotLabel(this.i18n, s.label || s.slot_name) : '';
  }

  statLabel(stat: string, fallback: string): string {
    const key = 'pob.up.stat.' + stat;
    const t = this.i18n.t(key);
    return t === key ? fallback : t;
  }

  itemName(en: string): string {
    return en ? this.data.gameName(en) : '';
  }

  modTypeLabel(type: string): string {
    const key = 'pob.up.modType.' + type.toLowerCase();
    const t = this.i18n.t(key);
    return t === key ? type : t;
  }

  fmtPct(v: number): string {
    if (!Number.isFinite(v)) return '0%';
    const n = Math.abs(v).toLocaleString(this.i18n.locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${n}%`;
  }

  fmtNum(v: number, digits = 2): string {
    return Number.isFinite(v) ? v.toLocaleString(this.i18n.locale(), { maximumFractionDigits: digits }) : '0';
  }

  // The PoB2 engine answers in English, so known codes get the interface text; TRADER_ERROR messages are already localized.
  private errorText(res: { error: string; code?: string }): string {
    const code = res.code || '';
    if (code === 'TRADER_ERROR') return res.error;
    for (const key of [`pob.up.err.${code}`, `compare.err.${code}.body`]) {
      const t = this.i18n.t(key);
      if (code && t !== key) return t;
    }
    return this.i18n.t('pob.up.err.generic', { msg: res.error });
  }

  private failed(err: unknown): void {
    this.error.set(this.errorText({ error: err instanceof Error ? err.message : String(err) }));
  }

  readonly weightsSummary = computed(() =>
    this.statWeights()
      .map((w) => `${this.statLabel(w.stat, w.label)} ${this.fmtNum(w.weightMult)}`)
      .join(' · '),
  );

  async loadAuth(force: boolean): Promise<void> {
    const r = await bridge.price.authStatus(force).catch(() => null);
    if (r?.ok) this.auth.set(r.data);
  }

  async login(): Promise<void> {
    this.authBusy.set(true);
    try {
      const r = await bridge.price.login();
      if (r.ok) this.auth.set(r.data);
      else this.error.set(r.error);
    } catch (err) {
      this.failed(err);
    } finally {
      this.authBusy.set(false);
    }
  }

  // Called by the page whenever the character or its loaded build changes.
  syncMeta(): void {
    const loaded = this.pob.loadedBuild();
    const key = this.profileKey();
    if (!key || !loaded || this.incoming > 0 || key === this.store.lastMetaKey) return;
    this.store.lastMetaKey = key;
    this.store.result.set(null);
    void this.loadMeta();
  }

  // An item sent from the game or from the comparison.
  takePendingItem(): boolean {
    const pending = this.pob.pendingTradeItem();
    if (!pending) return false;
    this.pob.clearPendingTradeItem();
    void this.handleIncomingItem(pending.raw);
    return true;
  }

  private profileKey(): string {
    const p = this.pob.activeProfile();
    // The character keeps the same id and file when pasted again; only the date tells.
    return p ? `${p.id}:${this.store.pastedAt()}|${p.xmlPath}|${p.context}|${p.itemSetId ?? ''}|${p.treeSetId ?? ''}|${p.loadoutId ?? ''}|${p.skillId ?? ''}` : '';
  }

  private buildOpts() {
    const prof = this.pob.activeProfile();
    return {
      buildPath: prof?.xmlPath,
      pobPath: this.pob.pobConfig().pobPath || undefined,
      context: prof?.context,
      itemSet: prof?.itemSetId || '',
      treeSet: prof?.treeSetId || '',
      loadout: prof?.loadoutId || '',
      skill: prof?.skillId || '',
    };
  }

  async loadMeta(): Promise<void> {
    if (!this.pob.activeProfile()?.xmlPath) return;
    this.store.loads.update((n) => n + 1);
    this.error.set('');
    const forKey = this.profileKey();
    try {
      const res = await bridge.pobTrader.getMeta(this.buildOpts());
      // Another build was chosen while this one loaded: its own request fills the screen.
      if (forKey !== this.profileKey()) return;
      if (!res.ok) {
        this.store.lastMetaKey = '';
        this.error.set(this.errorText(res));
        return;
      }
      this.meta.set(res.data);
      // Per build, not per item set/tree/loadout/skill: switching those keeps what the player typed.
      const buildKey = forKey.split('|').slice(0, 2).join('|');
      if (this.store.maxLevelFor !== buildKey) {
        this.store.maxLevelFor = buildKey;
        const lvl = res.data.build_meta?.level;
        // Without a limit the search brings items the character cannot equip yet.
        this.maxLevel.set(lvl && lvl > 0 ? lvl : null);
      }
      // The picked slot is gone (another character, a jewel socket no longer taken): back to the first one.
      if (!this.activeSlot()) {
        this.showSlot(FIRST_SLOT, null);
        this.clearSlotChoices();
      }
      this.store.lastModsKey = '';
      if (this.optionsUsed) void this.loadSlotMods();
    } catch (err) {
      if (forKey !== this.profileKey()) return;
      this.store.lastMetaKey = '';
      this.failed(err);
    } finally {
      this.store.loads.update((n) => n - 1);
    }
  }

  private async loadSlotMods(): Promise<void> {
    const slot = this.activeSlot();
    if (!this.pob.activeProfile()?.xmlPath || !slot) return;
    const baseline = this.tempBaselineRaw();
    const key = `${slot.slot_name}|${slot.node_id ?? ''}|${this.jewelType()}|${baseline.length}`;
    if (key === this.store.lastModsKey) return;
    this.store.lastModsKey = key;
    const o = this.buildOpts();
    const res = await bridge.pobTrader
      .listSlotMods({
        ...o,
        slotName: slot.slot_name,
        nodeId: slot.node_id ?? undefined,
        jewelType: this.jewelType(),
        baselineItemRaw: baseline || undefined,
      })
      .catch((err: unknown) => ({ ok: false as const, error: String(err) }));
    if (key !== this.store.lastModsKey) return;
    if (res.ok) this.slotMods.set(res.data.mods);
    else {
      this.store.lastModsKey = '';
      this.error.set(this.errorText(res));
    }
  }

  private async handleIncomingItem(copied: string): Promise<void> {
    this.error.set('');
    this.itemNotice.set('');
    this.detectedNotice.set('');
    if (!this.pob.activeProfile()?.xmlPath) {
      this.itemNotice.set(this.i18n.t('pob.up.fromItem.noBuild'));
      return;
    }
    const seq = ++this.incomingSeq;
    this.incoming++;
    this.store.loads.update((n) => n + 1);
    try {
      // PoB2 only reads English.
      const langErr = this.lang.isPt(copied) ? await this.lang.load() : null;
      if (seq !== this.incomingSeq) return;
      if (langErr) {
        this.error.set(this.errorText({ error: langErr, code: 'TRANSLATION_FAILED' }));
        return;
      }
      const raw = this.lang.translate(copied);
      if (!this.pob.loadedBuild()) await this.pob.loadActiveProfile();
      if (!this.meta() || this.store.lastMetaKey !== this.profileKey()) {
        this.store.lastMetaKey = this.profileKey();
        await this.loadMeta();
      }
      const det = await bridge.pobTrader.detectSlot({ ...this.buildOpts(), itemRaw: raw });
      // A newer item was sent, or the player clicked a slot meanwhile.
      if (seq !== this.incomingSeq) return;
      if (!det.ok) {
        this.error.set(this.errorText(det));
        return;
      }
      const d = det.data;
      if (!d.matched || !d.slot_name) {
        const label = this.itemName(d.item?.name || d.item?.base_name || d.item_name || '') || d.item_class || '—';
        this.itemNotice.set(this.i18n.t('pob.up.fromItem.notEquippable', { item: label }));
        return;
      }
      this.showSlot(screenSlot(d.slot_name), d.node_id ?? null);
      this.jewelType.set(d.jewel_type || 'Base');
      this.requiredMods.set([]);
      this.blockedMods.set([]);
      this.store.lastModsKey = '';
      const name = this.itemName(d.item?.name || '');
      const base = this.itemName(d.item?.base_name || '');
      this.tempBaselineRaw.set(d.needs_temp_baseline && d.item ? raw : '');
      this.tempBaselineLabel.set(d.needs_temp_baseline && d.item ? (name && base && name !== base ? `${name}, ${base}` : name || base) : '');
      this.detectedNotice.set(this.i18n.t('pob.up.fromItem.detected', { slot: this.slotName(this.activeSlot()) || d.slot_label || d.slot_name }));
      if (this.optionsUsed) void this.loadSlotMods();
    } catch (err) {
      this.failed(err);
      return;
    } finally {
      this.store.loads.update((n) => n - 1);
      this.incoming--;
      // Map/Boss or a set changed while the item was read: that change was waiting.
      if (!this.incoming) this.syncMeta();
    }
    if (this.searching()) this.searchQueued = true;
    else await this.runSearch();
  }

  clearTempBaseline(): void {
    this.tempBaselineRaw.set('');
    this.tempBaselineLabel.set('');
    this.detectedNotice.set('');
    this.store.lastModsKey = '';
    if (this.optionsUsed) void this.loadSlotMods();
  }

  private showSlot(slotName: string, nodeId: number | null): void {
    this.selectedSlot.set(slotName);
    this.selectedNodeId.set(nodeId);
    this.slotMods.set([]);
    this.modCandidate.set('');
    this.modMin.set(null);
  }

  // What was chosen or read for the slot that is no longer picked.
  private clearSlotChoices(): void {
    for (const s of [this.tempBaselineRaw, this.tempBaselineLabel, this.itemNotice, this.detectedNotice]) s.set('');
    this.requiredMods.set([]);
    this.blockedMods.set([]);
    this.store.lastModsKey = '';
  }

  pickSlot(slotName: string, nodeId: number | null): void {
    if (slotKey(slotName, nodeId) === this.selectedKey()) return;
    this.incomingSeq++;
    this.searchQueued = false;
    this.showSlot(slotName, nodeId);
    this.clearSlotChoices();
    if (this.optionsUsed) void this.loadSlotMods();
  }

  // The mod list of the slot is only read once the options were opened.
  openOptions(): void {
    this.optionsUsed = true;
    void this.loadSlotMods();
  }

  setJewelType(val: 'Base' | 'Radius'): void {
    this.jewelType.set(val);
    this.store.lastModsKey = '';
    void this.loadSlotMods();
  }

  setPages(v: unknown): void {
    const n = Math.round(Number(v));
    // Only an empty or invalid box means "all pages"; 0 is clamped to 1.
    this.fetchPages.set(Math.max(1, Math.min(MAX_PAGES, Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : MAX_PAGES)));
  }

  numOrNull(v: unknown): number | null {
    const n = Number(v);
    return v === '' || v === null || v === undefined || !Number.isFinite(n) ? null : n;
  }

  setWeight(stat: string, v: unknown): void {
    const val = Math.max(0, Math.min(5, Number(v) || 0));
    this.statWeights.update((list) => list.map((s) => (s.stat === stat ? { ...s, weightMult: val } : s)));
  }

  removeWeight(stat: string): void {
    this.statWeights.update((list) => (list.length > 1 ? list.filter((s) => s.stat !== stat) : list));
  }

  addWeight(): void {
    const def = this.meta()?.power_stats.find((s) => s.stat === this.addStatKey());
    if (!def) return;
    this.statWeights.update((list) => [...list, { stat: def.stat, label: def.label, weightMult: 0.5 }]);
    this.addStatKey.set('');
  }

  resetWeights(): void {
    this.statWeights.set(DEFAULT_WEIGHTS);
  }

  useBuildLevel(): void {
    const lvl = this.meta()?.build_meta?.level;
    if (lvl && lvl > 0) this.maxLevel.set(lvl);
  }

  addConstraint(kind: 'required' | 'blocked'): void {
    const id = this.modCandidate();
    const target = kind === 'required' ? this.requiredMods : this.blockedMods;
    if (!id || target().length >= MAX_CONSTRAINTS || target().some((m) => m.id === id)) return;
    const mod = this.slotMods().find((m) => m.id === id);
    target.update((list) => [...list, { id, text: mod?.text || id, min: this.modMin() }]);
    this.modCandidate.set('');
    this.modMin.set(null);
  }

  removeConstraint(kind: 'required' | 'blocked', id: string): void {
    (kind === 'required' ? this.requiredMods : this.blockedMods).update((list) => list.filter((m) => m.id !== id));
  }

  async runSearch(): Promise<void> {
    const slot = this.activeSlot();
    if (!this.pob.activeProfile()?.xmlPath || !slot?.supported || this.searching()) return;
    const positive = (v: number | null) => (v && v > 0 ? v : null);
    await this.run(() =>
      bridge.pobTrader.searchUpgrades({
        ...this.buildOpts(),
        slotName: slot.slot_name,
        nodeId: slot.node_id ?? undefined,
        jewelType: this.jewelType(),
        league: this.league(),
        tradeType: this.tradeType(),
        fetchPages: this.fetchPages(),
        adjustWeight: true,
        statWeights: this.statWeights(),
        includeCorrupted: this.includeCorrupted(),
        includeMirrored: this.includeMirrored(),
        includeRunes: this.augmentBehaviour() === 'Keep',
        augmentBehaviour: this.augmentBehaviour(),
        anointBehaviour: this.anointBehaviour(),
        maxPrice: positive(this.maxPrice()),
        maxPriceType: this.maxPriceType() || null,
        maxLevel: positive(this.maxLevel()),
        // The field is hidden for jewels, but keeps what was typed for the last slot.
        sockets: slot.is_jewel ? null : positive(this.minSockets()),
        onlyUnique: this.onlyUnique() && !!this.slotUnique(),
        minWeight: this.minWeight(),
        requiredMods: this.requiredMods(),
        blockedMods: this.blockedMods(),
        baselineItemRaw: this.tempBaselineRaw() || undefined,
      }),
    );
  }

  async runUrlSearch(): Promise<void> {
    const slot = this.activeSlot();
    const url = this.pasteUrl().trim();
    if (!this.pob.activeProfile()?.xmlPath || !slot || !url || this.searching()) return;
    if (!TRADE_SEARCH_LINK_RE.test(url)) {
      this.error.set(this.i18n.t('pob.up.url.invalid'));
      return;
    }
    await this.run(() =>
      bridge.pobTrader.evaluateUrl({
        ...this.buildOpts(),
        url,
        league: this.league(),
        fetchPages: this.fetchPages(),
        slotName: slot.slot_name,
        nodeId: slot.node_id ?? undefined,
        statWeights: this.statWeights(),
        augmentBehaviour: this.augmentBehaviour(),
        anointBehaviour: this.anointBehaviour(),
        baselineItemRaw: this.tempBaselineRaw() || undefined,
      }),
    );
  }

  private async run(call: () => Promise<{ ok: true; data: PobTraderSearchResult } | { ok: false; error: string }>): Promise<void> {
    await this.runOnce(call);
    if (!this.searchQueued) return;
    this.searchQueued = false;
    await this.runSearch();
  }

  private async runOnce(call: () => Promise<{ ok: true; data: PobTraderSearchResult } | { ok: false; error: string }>): Promise<void> {
    this.searching.set(true);
    this.error.set('');
    this.progress.set({ stage: 'weights' });
    const startedFor = this.profileKey();
    const slot = this.resultFor();
    try {
      const res = await call();
      // The player switched build or set while searching: this result belongs to the old one.
      if (this.profileKey() !== startedFor) return;
      if (!res.ok) {
        this.error.set(this.errorText(res));
        return;
      }
      if (res.data.sessionExpired) void this.loadAuth(true);
      this.store.result.set(res.data);
      this.store.resultKey.set(slot);
      this.store.selectedId.set('');
    } catch (err) {
      this.failed(err);
    } finally {
      this.searching.set(false);
      this.progress.set(null);
    }
  }
}
