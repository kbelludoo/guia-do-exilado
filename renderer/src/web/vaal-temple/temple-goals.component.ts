import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { GOAL_ART } from './temple-art';
import { GOALS, type Goal } from './temple-types';

@Component({
  selector: 'app-temple-goals',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="seg" role="group" [attr.aria-label]="'temple.goal' | t">
      @for (g of goals; track g) {
        <button type="button" [class.on]="value() === g" [attr.aria-pressed]="value() === g" (click)="pick.emit(g)"><img [src]="art[g]" width="22" height="22" alt="" />{{ 'temple.goal.' + g | t }}</button>
      }
    </div>
  `,
  styles: `
    .seg {
      display: flex;
      flex-wrap: wrap;
      gap: 3px;
      padding: 3px;
      border: 1px solid var(--line);
      border-radius: 11px;
      background: #171513;
    }
    button {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px 4px 7px;
      border: 0;
      border-radius: 8px;
      background: none;
      color: var(--muted);
      font: 600 var(--fs-sm) var(--font-body);
      white-space: nowrap;
      cursor: pointer;
      &:hover {
        color: var(--text);
      }
      &:focus-visible {
        outline: 2px solid var(--copper);
      }
      &.on {
        background: rgba(201, 138, 82, 0.2);
        color: #fff0dd;
        box-shadow: inset 0 0 0 1px rgba(201, 138, 82, 0.45);
      }
    }
  `,
})
export class TempleGoalsComponent {
  readonly value = input.required<Goal>();
  readonly pick = output<Goal>();
  protected readonly goals = GOALS;
  protected readonly art = GOAL_ART;
}
