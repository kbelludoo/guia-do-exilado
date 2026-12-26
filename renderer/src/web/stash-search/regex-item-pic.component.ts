import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { RegexArtService } from './regex-art.service';

// Height over width from which a picture is tilted (staves, spears), or it would be a thin line.
const TALL = 2.1;

@Component({
  selector: 'app-regex-item-pic',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (src()) {
      <img [src]="src()" alt="" loading="lazy" [class.tall]="tall()" (load)="measure($event)" />
    } @else {
      <app-icon [name]="icon()" [size]="16" [stroke]="1.6" />
    }
  `,
  styles: `
    :host {
      flex: none;
      display: grid;
      place-items: center;
      width: var(--pic);
      height: var(--pic);
      color: var(--copper-dim);
    }
    img {
      width: var(--pic);
      height: var(--pic);
      object-fit: contain;
      filter: brightness(1.25) drop-shadow(0 1px 2px rgba(0, 0, 0, 0.6));
    }
    .tall {
      transform: rotate(42deg) scale(1.3);
    }
  `,
})
export class RegexItemPicComponent {
  readonly item = input('');
  readonly icon = input('bag');

  private readonly art = inject(RegexArtService);
  protected readonly src = computed(() => (this.item() ? this.art.get(this.item()) : ''));
  protected readonly tall = linkedSignal({ source: this.src, computation: () => false });

  constructor() {
    void this.art.load();
  }

  protected measure(ev: Event): void {
    const img = ev.target as HTMLImageElement;
    this.tall.set(img.naturalHeight > img.naturalWidth * TALL);
  }
}
