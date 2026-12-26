import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { ConfigService, defaultHotkeys } from '../background/config.service';
import { LogWatcherService } from '../background/log-watcher.service';
import { isLayoutKey } from '../ui/key-label';
import { MOVED_NOTE_MS, movedTexts } from '../ui/hotkey-moved';
import { assignHotkeys, movedActions } from '../ui/hotkey-swap';
import { I18n } from '../i18n/i18n';
import { hotkeyState, type HotkeyId, type HotkeyState } from '../ui/hotkey-state';
import { HOTKEY_COLUMNS, hasConflict, refusedKey } from './help-hotkeys';

@Injectable()
export class HelpKeysService {
  private cfg = inject(ConfigService);
  private log = inject(LogWatcherService);
  private i18n = inject(I18n);
  private movedTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly defaults = defaultHotkeys();
  private readonly conflicts = computed(() => this.log.env().hotkeyConflicts ?? []);

  readonly columns = HOTKEY_COLUMNS;

  // Actions left without their key by the last restore, under the row that was restored.
  readonly moved = signal<{ ids: readonly HotkeyId[]; texts: string[] }>({ ids: [], texts: [] });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.movedTimer));
  }

  state(id: HotkeyId): HotkeyState {
    return hotkeyState(this.cfg.config(), id).state;
  }

  // Why the key does not work, as an i18n key ('' = it works).
  problem(ids: readonly HotkeyId[]): string {
    const bad = ids.find((id) => this.refused(id));
    if (!bad) return '';
    return isLayoutKey(this.cfg.config().hotkeys[bad]) ? 'help.hk.symbol' : 'help.hk.refused';
  }

  changed(ids: readonly HotkeyId[]): boolean {
    const hotkeys = this.cfg.config().hotkeys;
    return ids.some((id) => (hotkeys[id] ?? '').toLowerCase() !== (this.defaults[id] ?? '').toLowerCase());
  }

  restore(ids: readonly HotkeyId[]): void {
    const hotkeys = this.cfg.config().hotkeys as unknown as Record<string, string>;
    const next = assignHotkeys(hotkeys, ids.map((id) => [id, this.defaults[id] ?? '']));
    clearTimeout(this.movedTimer);
    this.moved.set({ ids, texts: movedTexts(this.i18n, movedActions(hotkeys, next, ids)) });
    this.movedTimer = setTimeout(() => this.moved.set({ ids: [], texts: [] }), MOVED_NOTE_MS);
    this.cfg.patch('hotkeys', next as never);
  }

  restoreAll(): void {
    // Not on this screen: its key would vanish unseen.
    const { rewardsScan } = this.cfg.config().hotkeys;
    this.cfg.patch('hotkeys', { ...defaultHotkeys(), rewardsScan });
  }

  firstRefused(): HotkeyId | undefined {
    return refusedKey(this.cfg.config().hotkeys, this.conflicts()).id;
  }

  private refused(id: HotkeyId): boolean {
    return hasConflict(this.cfg.config().hotkeys[id] ?? '', this.conflicts());
  }
}
