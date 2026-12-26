import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { copyTradeRegex } from '../background/trade-regex-copy';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { MapInfoService } from './map-info.service';
import { MapsState } from './maps.state';
import { WaystoneTradeService } from './waystone-trade.service';

const FLASH_MS = 1800;

@Component({
  selector: 'app-maps-actions',
  imports: [BusyDirective, TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-actions.component.html',
  styleUrl: './maps-actions.component.scss',
})
export class MapsActionsComponent {
  protected readonly state = inject(MapsState);
  private readonly maps = inject(MapInfoService);
  private readonly trade = inject(WaystoneTradeService);
  private readonly i18n = inject(I18n);

  // Shows the magnifier that opens the regex text, on the screen that hides it.
  readonly lens = input(false);

  protected readonly busy = signal(false);
  protected readonly done = signal<'' | 'copy' | 'save' | 'star'>('');
  protected readonly canUse = computed(() => !!this.state.search().text);
  private flashTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.flashTimer));
  }

  private flash(which: 'copy' | 'save' | 'star'): void {
    this.done.set(which);
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.done.set(''), FLASH_MS);
  }

  protected async copy(): Promise<void> {
    const text = this.state.search().text;
    if (!text) return;
    if (await bridge.clipboard.write(text).catch(() => false)) this.flash('copy');
    else this.state.flash(this.i18n.t('regex.copyFail'));
  }

  protected save(fav: boolean): void {
    if (this.state.saveSearch(fav)) this.flash(fav ? 'star' : 'save');
  }

  protected async openTrade(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      const s = this.state.search();
      // The map search is always built within the game's limit.
      const copied = await copyTradeRegex({ text: s.text, over: false, cut: s.cut });
      const r = await this.trade.open(this.maps.searchPrefs());
      const result = 'error' in r ? this.i18n.t('mp.t.error', { msg: r.error }) : this.i18n.t('mp.t.opened', { league: r.league });
      this.state.note([copied ? this.i18n.t(copied.key) : '', result].filter(Boolean).join(' '));
    } catch {
      this.state.note(this.i18n.t('rxl.trade.fail'));
    } finally {
      this.busy.set(false);
    }
  }
}
