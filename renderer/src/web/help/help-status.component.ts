import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { ClickOutsideDirective } from '../ui/click-outside.directive';
import { HelpStatusService, type StatusItem } from './help-status.service';

// One badge at the top of Help: green when all is well, red and pulsing with the first problem otherwise.
@Component({
  selector: 'app-help-status',
  imports: [TPipe, ClickOutsideDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wrap" (appClickOutside)="open.set(false)">
      <button type="button" class="pill" [class]="summary().tone" [attr.aria-expanded]="open()" (click)="open.set(!open())">
        <span class="mark">{{ summary().tone === 'bad' ? '!' : summary().tone === 'ok' ? '✓' : '…' }}</span>
        {{ summary().text | t: summary().params }}
        <span class="caret">▾</span>
      </button>
      @if (open()) {
        <div class="pop">
          @for (s of items(); track s.id) {
            <div class="it" [class]="s.tone">
              <i></i>
              <span>{{ s.text | t: s.params }}</span>
              @if (s.fix) {
                <button type="button" class="fix" (click)="resolve(s.fix)">{{ 'help.st.fix' | t }}</button>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: `
    .wrap {
      position: relative;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 14px;
      border: 1px solid rgba(127, 209, 139, 0.4);
      border-radius: 999px;
      background: rgba(127, 209, 139, 0.08);
      color: var(--ok);
      font-size: var(--fs-sm);
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      &.wait {
        border-color: var(--line-2);
        background: var(--panel);
        color: var(--muted);
      }
      &.bad {
        border: 2px solid #ff4d3d;
        background: rgba(224, 52, 40, 0.22);
        color: #ff8a7c;
        animation: alarm 1.2s ease-in-out infinite;
        animation-play-state: var(--loop-play, running);
      }
    }
    .mark {
      font-weight: 800;
    }
    .bad .mark {
      display: grid;
      place-items: center;
      width: 20px;
      height: 20px;
      border-radius: 50%;
      background: #ff4d3d;
      color: #1a0b08;
    }
    .caret {
      font-size: var(--fs-xs);
      opacity: 0.7;
    }
    @keyframes alarm {
      50% {
        box-shadow: 0 0 16px 3px rgba(255, 77, 61, 0.75);
        background: rgba(224, 52, 40, 0.38);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .pill.bad {
        animation: none;
        box-shadow: 0 0 12px 2px rgba(255, 77, 61, 0.6);
      }
    }
    .pop {
      position: absolute;
      right: 0;
      top: calc(100% + 8px);
      z-index: 20;
      display: grid;
      gap: 10px;
      min-width: 260px;
      padding: 12px 14px;
      border: 1px solid var(--line-2);
      border-radius: 14px;
      background: var(--panel-2);
      box-shadow: var(--shadow);
    }
    .it {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: var(--fs-sm);
      color: var(--text-2);
      white-space: nowrap;
      i {
        flex: none;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--ok);
      }
      span {
        flex: 1;
      }
      &.bad {
        color: #ff8a7c;
        i {
          background: #ff4d3d;
        }
      }
      &.wait i {
        background: var(--muted);
      }
    }
    .fix {
      border: 0;
      background: none;
      color: var(--copper-2);
      font-size: var(--fs-xs);
      font-weight: 600;
      cursor: pointer;
      &:hover {
        color: var(--ember);
      }
    }
  `,
})
export class HelpStatusComponent {
  private status = inject(HelpStatusService);
  protected readonly open = signal(false);
  protected readonly items = this.status.items;
  protected readonly summary = this.status.summary;

  protected resolve(f: NonNullable<StatusItem['fix']>): void {
    this.open.set(false);
    this.status.resolve(f);
  }
}
