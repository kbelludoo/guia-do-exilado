import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, linkedSignal } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { LogWatcherService } from '../background/log-watcher.service';
import { TPipe } from '../i18n/i18n';
import { hotkeyState, type HotkeyId } from '../ui/hotkey-state';
import { IconComponent } from '../ui/icon.component';
import { isLayoutKey } from '../ui/key-label';
import { FIX_FLOWS, FIX_NODES, GO_DISCORD, type FixGo } from './help-fix';
import { GAME_HOTKEYS, hasConflict } from './help-hotkeys';
import { HelpNavService } from './help-nav.service';
import { HelpReportComponent } from './help-report.component';
import { HelpStatusService } from './help-status.service';

interface KeyAnswer {
  text: string;
  params?: Record<string, string>;
  go: FixGo;
}

const GO_CHANGE: FixGo = { label: 'help.fix.goChange', keys: true };

@Component({
  selector: 'app-help-fix',
  imports: [TPipe, IconComponent, HelpReportComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './help-fix.component.html',
  styleUrls: ['./shared.scss', './help-fix.component.scss'],
})
export class HelpFixComponent {
  private cfg = inject(ConfigService);
  private log = inject(LogWatcherService);
  private nav = inject(HelpNavService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  protected readonly status = inject(HelpStatusService);

  protected readonly flows = FIX_FLOWS;
  protected readonly nodes = FIX_NODES;
  protected readonly pickKeys = GAME_HOTKEYS;

  protected readonly open = computed(() => {
    const target = this.nav.target();
    return target.view === 'fix' ? target.flow : '';
  });
  // The questions already answered start over with each problem.
  private readonly answers = linkedSignal<string, readonly string[]>({ source: this.open, computation: () => [] });
  protected readonly picked = linkedSignal<string, HotkeyId | null>({ source: this.open, computation: () => null });

  protected readonly path = computed(() => {
    const flow = FIX_FLOWS.find((f) => f.id === this.open());
    return flow ? [flow.start, ...this.answers()] : [];
  });

  protected readonly keyAnswer = computed<KeyAnswer | null>(() => {
    const id = this.picked();
    if (!id) return null;
    const config = this.cfg.config();
    const { keys, state } = hotkeyState(config, id);
    if (state === 'off') return { text: 'help.fix.keyOff', go: { label: 'help.fix.goSettings', route: '/configuracoes' } };
    if (state === 'unset') return { text: 'help.fix.keyUnset', go: GO_CHANGE };
    if (isLayoutKey(config.hotkeys[id])) return { text: 'help.fix.keySymbol', params: { k: keys }, go: GO_CHANGE };
    if (hasConflict(config.hotkeys[id] ?? '', this.log.env().hotkeyConflicts ?? [])) return { text: 'help.fix.keyRefused', params: { k: keys }, go: GO_CHANGE };
    return { text: 'help.fix.keyOk', params: { k: keys }, go: GO_DISCORD };
  });

  protected toggle(id: string): void {
    this.nav.fix(this.open() === id ? '' : id);
  }

  protected answer(next: string): void {
    this.answers.update((a) => [...a, next]);
    this.keepFocus();
  }

  protected restart(): void {
    this.answers.set([]);
    this.picked.set(null);
    this.keepFocus();
  }

  // The clicked answer disappears: the keyboard stays in the conversation.
  private keepFocus(): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.talk')?.focus({ preventScroll: true }), { injector: this.injector });
  }

  protected follow(go: FixGo): void {
    if (go.flow) this.nav.fix(go.flow);
    else if (go.route) this.nav.open(go.route);
    else if (go.keys) this.nav.keys(this.picked() ?? '');
    else if (go.discord) this.nav.discord();
  }
}
