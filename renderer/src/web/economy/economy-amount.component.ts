import { ChangeDetectionStrategy, Component, input } from '@angular/core';

// A value with the picture of its currency; the name is written only when there is no picture.
@Component({
  selector: 'app-eco-amount',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `{{ text() }}@if (src()) {<img [src]="src()" [alt]="name()" [title]="name()" />} @else {&ngsp;{{ name() }}}`,
  styles: `
    :host {
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    img {
      width: 20px;
      height: 20px;
      margin-left: 3px;
      object-fit: contain;
      vertical-align: -5px;
    }
  `,
})
export class EconomyAmountComponent {
  readonly text = input.required<string>();
  readonly src = input('');
  readonly name = input('');
}
