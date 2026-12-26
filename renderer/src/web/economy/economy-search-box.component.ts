import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { TPipe } from '../i18n/i18n';

@Component({
  selector: 'app-eco-search-box',
  imports: [IconComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-icon name="search" [size]="16" />
    <input type="search" [placeholder]="placeholder() | t" [attr.aria-label]="placeholder() | t" [value]="value()" (input)="value.set($any($event.target).value)" />
  `,
  styles: `
    :host {
      position: relative;
      display: block;
    }
    app-icon {
      position: absolute;
      left: 14px;
      top: 50%;
      translate: 0 -50%;
      color: var(--muted);
      pointer-events: none;
    }
    input {
      box-sizing: border-box;
      width: 100%;
      height: 38px;
      padding: 0 14px 0 40px;
      border: 1px solid var(--line-2);
      border-radius: 999px;
      background: var(--bg-2);
      color: var(--text);
      font: inherit;
      font-size: var(--fs-sm);
    }
    input:focus {
      outline: none;
      border-color: var(--copper-dim);
    }
  `,
})
export class EconomySearchBoxComponent {
  readonly value = model('');
  readonly placeholder = input('eco.search');
}
