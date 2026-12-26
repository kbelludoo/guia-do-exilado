import { ChangeDetectionStrategy, Component, input, linkedSignal } from '@angular/core';

// Picture and name of an item; without a picture its place stays, so the names line up.
@Component({
  selector: 'app-eco-item',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (src() && !broken()) {
      <img [src]="src()" alt="" loading="lazy" (error)="broken.set(true)" />
    } @else {
      <i class="ph"></i>
    }
    <span class="name" [title]="name()">{{ name() }}</span>
    <ng-content />
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
      color: var(--text);
    }
    img,
    .ph {
      flex: none;
      width: 26px;
      height: 26px;
      object-fit: contain;
    }
    .ph {
      border-radius: 7px;
      background: rgba(255, 240, 220, 0.05);
    }
    .name {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
  `,
})
export class EconomyItemComponent {
  readonly src = input('');
  readonly name = input.required<string>();
  protected readonly broken = linkedSignal({ source: this.src, computation: () => false });
}
