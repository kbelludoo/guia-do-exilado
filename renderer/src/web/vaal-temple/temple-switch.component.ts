import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'app-temple-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button type="button" role="switch" [class.on]="on()" [attr.aria-checked]="on()" [title]="hint()" (click)="toggled.emit()"><i></i>{{ label() }}</button>`,
  styles: `
    button {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 4px 0;
      border: 0;
      background: none;
      color: var(--muted);
      font: 600 var(--fs-xs) var(--font-body);
      white-space: nowrap;
      cursor: pointer;
      &:focus-visible {
        outline: 2px solid var(--copper);
        outline-offset: 3px;
        border-radius: 6px;
      }
      &.on {
        color: var(--text);
        i {
          border-color: var(--copper);
          background: #3a2416;
          &::after {
            left: 15px;
            background: var(--copper-2);
          }
        }
      }
    }
    i {
      position: relative;
      width: 30px;
      height: 17px;
      border: 1px solid var(--line-2);
      border-radius: 9px;
      background: #0f0d0b;
      &::after {
        content: '';
        position: absolute;
        left: 2px;
        top: 2px;
        width: 11px;
        height: 11px;
        border-radius: 50%;
        background: var(--muted);
        transition: left 0.16s;
      }
    }
  `,
})
export class TempleSwitchComponent {
  readonly on = input.required<boolean>();
  readonly label = input.required<string>();
  readonly hint = input('');
  readonly toggled = output<void>();
}
