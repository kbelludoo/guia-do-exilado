import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, effect, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { HotkeyFieldComponent } from '../ui/hotkey-field.component';
import type { HotkeyId } from '../ui/hotkey-state';
import { IconComponent } from '../ui/icon.component';
import type { HotkeyRow } from './help-hotkeys';
import { HelpKeysService } from './help-keys.service';
import { HelpNavService } from './help-nav.service';
import { HelpTopKeysComponent } from './help-top-keys.component';

const RESET_CONFIRM_MS = 4000;

@Component({
  selector: 'app-help-keys',
  imports: [TPipe, IconComponent, HotkeyFieldComponent, HelpTopKeysComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './help-keys.component.html',
  styleUrls: ['./shared.scss', './help-keys.component.scss'],
})
export class HelpKeysComponent {
  private nav = inject(HelpNavService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  protected readonly keys = inject(HelpKeysService);
  protected readonly confirmReset = signal(false);
  private resetTimer = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.resetTimer));
    effect(() => {
      const wanted = this.nav.wantedKey();
      if (!wanted) return;
      this.nav.wantedKey.set('');
      const id = wanted === 'refused' ? this.keys.firstRefused() : wanted;
      if (id) afterNextRender(() => this.focusKey(id), { injector: this.injector });
    });
  }

  protected isOff(row: HotkeyRow): boolean {
    return row.keys.every((id) => this.keys.state(id) === 'off');
  }

  // First click asks, a second click within a few seconds restores every key.
  protected restoreAll(): void {
    clearTimeout(this.resetTimer);
    const sure = this.confirmReset();
    this.confirmReset.set(!sure);
    if (sure) this.keys.restoreAll();
    else this.resetTimer = window.setTimeout(() => this.confirmReset.set(false), RESET_CONFIRM_MS);
  }

  // Shows the key and leaves it ready for a new one.
  private focusKey(id: HotkeyId): void {
    const field = this.host.nativeElement.querySelector<HTMLElement>(`[data-hk="${id}"]`);
    field?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    field?.querySelector<HTMLInputElement>('input.hk')?.focus({ preventScroll: true });
  }
}
