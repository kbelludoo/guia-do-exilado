import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { goalChecks } from './temple-engine';
import type { Board, Goal } from './temple-types';

@Component({
  selector: 'app-temple-checks',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (c of checks(); track c.key) {
      <span [class.ok]="c.ok" [class.bad]="c.bad"><app-icon [name]="c.bad ? 'info' : c.ok ? 'circleCheck' : 'target'" [size]="15" />{{ 'temple.check.' + c.key | t: { n: c.n ?? 0 } }}</span>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
      font-size: var(--fs-sm);
    }
    span {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--muted);
      &.ok {
        color: var(--text);
        app-icon {
          color: var(--ok);
        }
      }
      &.bad {
        color: #ff9d8f;
      }
    }
  `,
})
export class TempleChecksComponent {
  readonly board = input.required<Board>();
  readonly goal = input.required<Goal>();
  protected readonly checks = computed(() => goalChecks(this.board(), this.goal()));
}
