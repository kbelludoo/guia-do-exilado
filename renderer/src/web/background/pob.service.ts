import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import {
  bridge,
  type AnointRecipe,
  type Pob2GemInfo,
  type Pob2Tree,
  type PobBuildData,
  type PobDamageSkill,
  type PobDiscoveryData,
  type PobEvaluateData,
  type PobLoadBuildData,
  type PobPresetsData,
  type PobReply,
  type PobValidationData,
  type PobWorkerStatus,
  type CharacterImportResult,
} from './bridge';
import { ConfigService } from './config.service';
import { I18n } from '../i18n/i18n';
import { ItemLangService } from '../item-check/item-lang.service';
import { CHARACTER_PROFILE_ID, type PobBuildProfile, type PobContext } from './models';

export { CHARACTER_PROFILE_ID };

@Injectable({ providedIn: 'root' })
export class PobService implements OnDestroy {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  private lang = inject(ItemLangService);
  private unsubStatus: (() => void) | null = null;

  readonly workerStatus = signal<PobWorkerStatus>({
    state: 'idle',
    running: false,
    pid: null,
    pobPath: '',
    buildPath: '',
    lastError: '',
  });
  readonly discovery = signal<PobDiscoveryData | null>(null);
  readonly validation = signal<PobValidationData | null>(null);
  readonly loadedBuild = signal<PobLoadBuildData | null>(null);
  readonly presets = signal<PobPresetsData | null>(null);
  readonly busy = signal(false);
  // The folder dialog is open: only its button waits.
  readonly picking = signal(false);
  readonly error = signal('');
  readonly errorCode = signal('');
  readonly errorDetail = signal('');

  readonly pobConfig = computed(() => this.cfg.config().pob);
  private readonly allProfiles = computed(() => this.pobConfig().profiles ?? []);
  // Saved builds (Build do guia › Trocar build): My character is never one of them.
  readonly profiles = computed(() => this.allProfiles().filter((p) => p.id !== CHARACTER_PROFILE_ID));
  // The followed build's own PoB; none when it has no PoB.
  readonly followedProfile = computed<PobBuildProfile | null>(() => {
    const id = this.pobConfig().activeProfileId;
    return id ? (this.profiles().find((p) => p.id === id && p.xmlPath) ?? null) : null;
  });
  readonly characterProfile = computed<PobBuildProfile | null>(() => {
    const id = this.cfg.config().character?.profileId;
    return id ? (this.allProfiles().find((p) => p.id === id && p.xmlPath) ?? null) : null;
  });
  // Upgrader and Comparador only use the player's character, never the followed build.
  readonly activeProfile = this.characterProfile;
  readonly ready = computed(
    () => !!this.pobConfig().pobPath && !!this.activeProfile()?.xmlPath && this.validation()?.valid !== false,
  );

  constructor() {
    if (bridge.isElectron) {
      this.unsubStatus = bridge.pob.onStatus((st) => this.workerStatus.set(st));
      void bridge.pob.status().then((st) => this.workerStatus.set(st));
    }
  }

  ngOnDestroy(): void {
    this.unsubStatus?.();
  }

  clearError(): void {
    this.error.set('');
    this.errorCode.set('');
    this.errorDetail.set('');
  }

  // Picked up and cleared by the upgrade search.
  readonly pendingTradeItem = signal<{ raw: string; at: number } | null>(null);

  requestTradeUpgradeFromItem(raw: string, at = Date.now()): void {
    this.pendingTradeItem.set({ raw: String(raw || ''), at });
  }

  clearPendingTradeItem(): void {
    this.pendingTradeItem.set(null);
  }

  private setErr(res: { error?: string; code?: string }, kind: 'item' | 'build' = 'build'): void {
    const code = String(res.code || '');
    // My character's file is gone: pasting again brings it back.
    const lost = code === 'BUILD_NOT_FOUND' && !!this.characterProfile();
    const key = lost ? 'character.err.missing' : (ERROR_KEYS[code] ?? (kind === 'item' ? 'pob.err.item' : 'pob.err.generic'));
    // Messages the main process already writes for the player (e.g. an invalid search link) are kept as they are.
    this.error.set(code === 'INVALID_URL' && res.error ? res.error : this.i18n.t(key));
    this.errorCode.set(code);
    this.errorDetail.set(String(res.error || ''));
  }

  async discover(autoSelect = true): Promise<PobDiscoveryData | null> {
    if (!bridge.isElectron) return null;
    this.busy.set(true);
    this.clearError();
    try {
      const res = await bridge.pob.discover(this.pobConfig().pobPath);
      if (!res.ok) {
        this.setErr(res);
        return null;
      }
      this.discovery.set(res.data);
      const lost = !this.pobConfig().pobPath || this.validation()?.valid === false;
      if (autoSelect && lost && res.data.selected) {
        this.cfg.patch('pob', { pobPath: res.data.selected.path });
        this.validation.set({
          valid: true,
          path: res.data.selected.path,
          version: res.data.selected.version,
          layout: res.data.selected.layout,
          status: res.data.selected.identity_status,
        });
      }
      return res.data;
    } finally {
      this.busy.set(false);
    }
  }

  async validatePath(pobPath?: string): Promise<PobValidationData | null> {
    if (!bridge.isElectron) return null;
    const target = (pobPath ?? this.pobConfig().pobPath ?? '').trim();
    if (!target) {
      this.validation.set(null);
      return null;
    }
    this.busy.set(true);
    this.clearError();
    try {
      const res = await bridge.pob.validate(target);
      if (!res.ok) {
        this.setErr(res);
        return null;
      }
      this.validation.set(res.data);
      if (!res.data.valid) {
        this.error.set(this.i18n.t('pob.err.path'));
        this.errorCode.set(res.data.code || 'POB_PATH_INVALID');
        this.errorDetail.set(res.data.message || '');
      }
      return res.data;
    } finally {
      this.busy.set(false);
    }
  }

  async pickPobFolder(): Promise<boolean> {
    if (!bridge.isElectron) return false;
    this.picking.set(true);
    try {
      const picked = await bridge.pob.pickFolder();
      return !!picked && (await this.setPobPath(picked));
    } finally {
      this.picking.set(false);
    }
  }

  async setPobPath(pobPath: string): Promise<boolean> {
    const clean = pobPath.trim();
    if (!clean) return false;
    const val = await this.validatePath(clean);
    if (!val?.valid) return false;
    this.cfg.patch('pob', { pobPath: val.path || clean });
    if (this.activeProfile()) {
      await this.loadActiveProfile();
    }
    return true;
  }

  async addProfileFromXml(): Promise<PobBuildProfile | null> {
    if (!bridge.isElectron) return null;
    this.clearError();
    const xmlPath = await bridge.pob.pickXml();
    if (!xmlPath) return null;
    const saved = this.profiles().find((p) => p.xmlPath === xmlPath);
    if (saved) return saved;
    const base = xmlPath.split(/[\\/]/).pop() || 'Build PoB2';
    const name = base.replace(/\.xml$/i, '').slice(0, 50) || 'Build PoB2';
    const profile: PobBuildProfile = {
      id: `pob-${Date.now()}`,
      name,
      sourceKind: 'xml',
      xmlPath,
      context: 'MAP',
      updatedAt: Date.now(),
    };
    this.cfg.update((c) => ({
      ...c,
      pob: {
        ...c.pob,
        profiles: [...(c.pob.profiles ?? []), profile],
      },
    }));
    return profile;
  }

  private defaultName(meta?: { className?: string; ascendClassName?: string; level?: string }): string {
    const asc = meta?.ascendClassName && meta.ascendClassName.toLowerCase() !== 'none' ? meta.ascendClassName : meta?.className;
    return [asc, meta?.level ? `${this.i18n.t('level.char')} ${meta.level}` : ''].filter(Boolean).join(' · ');
  }

  // Any import error comes back as its code; the page shows the message.
  async setCharacter(input: string): Promise<CharacterImportResult> {
    const clean = input.trim();
    if (!clean) return { ok: false, code: 'empty' };
    return this.saveCharacter(() => bridge.character.import(clean), /^https?:\/\//i.test(clean) ? clean : '');
  }

  openCharacterFile(): Promise<CharacterImportResult> {
    return this.saveCharacter(() => bridge.character.openFile(), '');
  }

  private async saveCharacter(read: () => Promise<CharacterImportResult>, sourceUrl: string): Promise<CharacterImportResult> {
    this.busy.set(true);
    let res: CharacterImportResult;
    try {
      res = await read();
      if (!res.ok) return res;
      const { level, className, ascendancy } = res.meta;
      const profile: PobBuildProfile = {
        id: CHARACTER_PROFILE_ID,
        name: this.defaultName({ className, ascendClassName: ascendancy, level: level ? String(level) : '' }) || 'PoB2',
        sourceKind: 'code',
        xmlPath: res.xmlPath,
        context: this.characterProfile()?.context ?? 'MAP',
        skillId: this.characterProfile()?.skillId,
        meta: { className, ascendClassName: ascendancy, level: level ? String(level) : '' },
        updatedAt: Date.now(),
      };
      this.cfg.update((c) => ({
        ...c,
        // The first paste turns the comparison on (Ctrl+Shift+C, upgrade tile); a later turn-off in Settings is kept.
        pob: { ...c.pob, enabled: c.character?.profileId ? c.pob.enabled : true, profiles: [...(c.pob.profiles ?? []).filter((p) => p.id !== CHARACTER_PROFILE_ID), profile] },
        character: { profileId: CHARACTER_PROFILE_ID, pastedAt: Date.now(), level, className, ascendancy, sourceUrl },
      }));
    } finally {
      this.busy.set(false);
    }
    // The old character's numbers never stay next to the new one's items.
    this.loadedBuild.set(null);
    this.presets.set(null);
    await this.loadActiveProfile();
    return res;
  }

  async clearCharacter(): Promise<void> {
    const prof = this.allProfiles().find((p) => p.id === CHARACTER_PROFILE_ID);
    if (prof?.xmlPath && bridge.isElectron) await bridge.pob.deleteXml(prof.xmlPath);
    this.cfg.update((c) => ({
      ...c,
      pob: { ...c.pob, profiles: (c.pob.profiles ?? []).filter((p) => p.id !== CHARACTER_PROFILE_ID) },
      character: { profileId: '', pastedAt: 0, level: null, className: '', ascendancy: '', sourceUrl: '' },
    }));
    await this.loadActiveProfile();
  }

  // My character shows under its own name, whatever the profile holds.
  profileLabel(p: PobBuildProfile | null | undefined): string {
    if (!p) return '';
    return p.id === CHARACTER_PROFILE_ID ? this.i18n.t('nav.myCharacter') : p.name;
  }

  // Only FollowService calls this: marks the saved build being followed ('' = none).
  setFollowed(id: string): void {
    if (this.pobConfig().activeProfileId !== id) this.cfg.patch('pob', { activeProfileId: id });
  }

  // A followed build imported with a PoB file joins the saved builds (same id as the link).
  addLinkedProfile(p: { id: string; name: string; xmlPath: string; sourceUrl: string; className: string; ascendClassName: string }): void {
    if (this.profiles().some((x) => x.id === p.id)) return;
    const profile: PobBuildProfile = {
      id: p.id,
      name: p.name.slice(0, 50) || 'Build PoB2',
      sourceKind: 'code',
      xmlPath: p.xmlPath,
      sourceRef: p.sourceUrl || undefined,
      context: 'MAP',
      meta: { className: p.className, ascendClassName: p.ascendClassName },
      updatedAt: Date.now(),
    };
    this.cfg.update((c) => ({
      ...c,
      pob: { ...c.pob, profiles: [...(c.pob.profiles ?? []), profile] },
    }));
  }

  renameProfile(id: string, name: string): void {
    const clean = name.trim().slice(0, 50);
    if (!clean) return;
    this.cfg.update((c) => ({
      ...c,
      pob: {
        ...c.pob,
        profiles: (c.pob.profiles ?? []).map((p) => (p.id === id ? { ...p, name: clean, updatedAt: Date.now() } : p)),
      },
    }));
  }

  // A build opened from a file only tells its class once it is read.
  fillClass(id: string, className: string, ascendancy: string): void {
    if (!className || this.profiles().find((p) => p.id === id)?.meta) return;
    this.cfg.update((c) => ({
      ...c,
      pob: { ...c.pob, profiles: (c.pob.profiles ?? []).map((p) => (p.id === id ? { ...p, meta: { className, ascendClassName: ascendancy } } : p)) },
    }));
  }

  async deleteProfile(id: string): Promise<void> {
    const current = this.profiles();
    const target = current.find((p) => p.id === id);
    if (!target) return;
    if (target.sourceKind !== 'xml' && target.xmlPath && bridge.isElectron) {
      await bridge.pob.deleteXml(target.xmlPath);
    }
    const remaining = this.allProfiles().filter((p) => p.id !== id);
    const nextActive = this.pobConfig().activeProfileId === id ? '' : this.pobConfig().activeProfileId;
    this.cfg.patch('pob', { activeProfileId: nextActive, profiles: remaining });
  }

  private patchProfile(id: string, patch: Partial<PobBuildProfile>): void {
    this.cfg.update((c) => ({
      ...c,
      pob: {
        ...c.pob,
        profiles: (c.pob.profiles ?? []).map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)),
      },
    }));
  }

  private loadSeq = 0;

  async loadActiveProfile(): Promise<boolean> {
    const prof = this.activeProfile();
    const seq = ++this.loadSeq;
    if (!prof || !prof.xmlPath) {
      this.busy.set(false);
      this.loadedBuild.set(null);
      this.presets.set(null);
      return false;
    }
    this.busy.set(true);
    this.clearError();
    try {
      const res = await bridge.pob.loadBuild({
        pobPath: this.pobConfig().pobPath || undefined,
        buildPath: prof.xmlPath,
        context: prof.context || 'MAP',
        itemSet: prof.itemSetId || '',
        treeSet: prof.treeSetId || '',
        loadout: prof.loadoutId || '',
        skill: prof.skillId || '',
      });
      // A build chosen meanwhile has its own load: this older answer is dropped.
      if (seq !== this.loadSeq) return false;
      // The build was updated without the chosen loadout: it opens as it was saved, and the message says so.
      if (!res.ok && res.code === 'LOADOUT_NOT_FOUND' && prof.loadoutId) {
        this.patchProfile(prof.id, { loadoutId: '' });
        const loaded = await this.loadActiveProfile();
        if (loaded) this.setErr(res);
        return loaded;
      }
      if (!res.ok) {
        this.setErr(res);
        return false;
      }
      this.loadedBuild.set(res.data);
      this.presets.set(res.data.presets);
      return true;
    } finally {
      if (seq === this.loadSeq) this.busy.set(false);
    }
  }

  async updatePreset(change: {
    context?: PobContext;
    itemSetId?: string;
    treeSetId?: string;
    loadoutId?: string;
    skillId?: string;
  }): Promise<boolean> {
    const prof = this.activeProfile();
    if (!prof) return false;
    // PoB2 applies the sets after the loadout: older choices would undo it.
    const patch = change.loadoutId ? { ...change, itemSetId: '', treeSetId: '' } : change;
    this.patchProfile(prof.id, patch);
    if (!bridge.isElectron) return this.loadActiveProfile();
    this.busy.set(true);
    this.clearError();
    try {
      if (!this.loadedBuild()) {
        return await this.loadActiveProfile();
      }
      // Everything goes, not only what changed: a search running now may have loaded the build with older choices.
      const now = { ...prof, ...patch };
      const res = await bridge.pob.setPreset({
        context: now.context,
        itemSet: now.itemSetId || '',
        treeSet: now.treeSetId || '',
        loadout: now.loadoutId || '',
        skill: now.skillId || '',
      });
      if (!res.ok) {
        if (res.code === 'NO_BUILD_LOADED') {
          return await this.loadActiveProfile();
        }
        this.setErr(res);
        return false;
      }
      this.loadedBuild.set(res.data);
      this.presets.set(res.data.presets);
      return true;
    } finally {
      this.busy.set(false);
    }
  }

  async evaluateText(itemRaw: string): Promise<PobReply<PobEvaluateData>> {
    const prof = this.activeProfile();
    if (!prof || !prof.xmlPath) {
      return { ok: false, error: 'No PoB2 build profile selected.', code: 'NO_BUILD_LOADED' };
    }
    this.busy.set(true);
    this.clearError();
    try {
      // PoB2 only reads English.
      const langErr = this.lang.isPt(itemRaw) ? await this.lang.load() : null;
      if (langErr) {
        const fail = { ok: false as const, error: langErr, code: 'TRANSLATION_FAILED' };
        this.setErr(fail, 'item');
        return fail;
      }
      const res = await bridge.pob.evaluate({
        itemRaw: this.lang.translate(itemRaw),
        buildPath: prof.xmlPath,
        pobPath: this.pobConfig().pobPath || undefined,
        context: prof.context || 'MAP',
        itemSet: prof.itemSetId || '',
        treeSet: prof.treeSetId || '',
        loadout: prof.loadoutId || '',
        skill: prof.skillId || '',
      });
      if (!res.ok) this.setErr(res, 'item');
      return res;
    } finally {
      this.busy.set(false);
    }
  }

  // These calls do not touch the Upgrader's busy/error signals: each feature shows its own message.

  damageSkills(): Promise<PobReply<PobDamageSkill[]>> {
    const prof = this.activeProfile();
    return bridge.pob.damageSkills({
      pobPath: this.pobConfig().pobPath || undefined,
      buildPath: prof?.xmlPath || '',
      context: prof?.context || 'MAP',
      itemSet: prof?.itemSetId || '',
      treeSet: prof?.treeSetId || '',
      loadout: prof?.loadoutId || '',
      skill: prof?.skillId || '',
    });
  }

  // Missing id = active build.
  buildData(profileId?: string): Promise<PobReply<PobBuildData>> {
    return bridge.pob.buildData(profileId);
  }

  pob2Tree(version?: string): Promise<PobReply<Pob2Tree>> {
    return bridge.pob2.tree(version);
  }

  anointRecipes(): Promise<PobReply<{ version: string; recipes: AnointRecipe[] }>> {
    return bridge.pob2.anoints();
  }

  gemsInfo(): Promise<PobReply<Record<string, Pob2GemInfo>>> {
    return bridge.pob2.gems();
  }

  pob2ErrorText(res: { code?: string }): string {
    const key = { POB2_MISSING: 'pob2.missing', NO_BUILD: 'pob2.noBuild', APP_ONLY: 'pob2.appOnly' }[String(res.code || '')] ?? 'pob2.readFailed';
    return this.i18n.t(key);
  }
}

const ERROR_KEYS: Record<string, string> = {
  UNSUPPORTED_GAME_LANGUAGE: 'pob.err.lang',
  TRANSLATION_FAILED: 'pob.err.translate',
  ITEM_PARSE_FAILED: 'pob.err.item',
  ITEM_UNSUPPORTED: 'pob.err.slot',
  ITEM_INCOMPATIBLE: 'pob.err.slot',
  SLOT_INVALID: 'pob.err.slot',
  WEAPON_SWAP_UNSUPPORTED: 'pob.err.weaponSwap',
  RESTORE_FAILED: 'pob.err.generic',
  WORKER_UNHEALTHY: 'pob.err.worker',
  POB_PATH_INVALID: 'pob.err.path',
  POB_PATH_UNTRUSTED: 'pob.err.untrusted',
  POB_FIRST_RUN: 'pob.err.firstRun',
  BUILD_NOT_FOUND: 'pob.err.build',
  BUILD_PARSE_FAILED: 'pob.err.build',
  NO_BUILD_LOADED: 'pob.err.noBuild',
  LOADOUT_NOT_FOUND: 'pob.err.loadout',
};
