import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { I18n } from '../i18n/i18n';
import { hotkeyState, type HotkeyId } from '../ui/hotkey-state';
import { helpSegments } from './help-text';

// Text with **bold**, [[k:Key]] and the player's own [[hk:hotkey]].
@Component({
  selector: 'app-help-rich',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (s of segs(); track $index) {@switch (s.kind) {@case ('b') {<b>{{ s.t }}</b>}@case ('key') {<kbd>{{ s.t }}</kbd>}@case ('hk') {@let k = key(s.t);<kbd [class.off]="!k.on">{{ k.text }}</kbd>}@default {<span>{{ s.t }}</span>}}}`,
  styles: `
    b {
      color: #f0dcb4;
      font-weight: 600;
    }
    kbd {
      display: inline-block;
      padding: 1px 8px;
      border: 1px solid var(--copper-dim);
      border-bottom-width: 2px;
      border-radius: 6px;
      background: #2a1f15;
      color: #f0dcb4;
      font: inherit;
      font-size: var(--fs-xs);
      line-height: 1.4;
      white-space: nowrap;
      &.off {
        border-color: var(--line-2);
        background: transparent;
        color: var(--muted);
        font-style: italic;
      }
    }
  `,
})
export class HelpRichComponent {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  readonly text = input.required<string>();
  protected readonly segs = computed(() => helpSegments(this.text()));

  protected key(id: string): { text: string; on: boolean } {
    const { keys, state } = hotkeyState(this.cfg.config(), id as HotkeyId);
    if (state === 'on') return { text: keys, on: true };
    return { text: this.i18n.t(state === 'off' ? 'help.off' : 'help.unset'), on: false };
  }
}
