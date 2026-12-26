import { ChangeDetectionStrategy, Component, input, linkedSignal } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { isTall } from '../ui/item-picture';
import { ProgressRingComponent } from '../ui/progress-ring.component';

// One of the two items being compared; the ring shows the score.
@Component({
  selector: 'app-compare-medal',
  imports: [IconComponent, ProgressRingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.ringed]': 'score() !== null' },
  template: `
    @if (score() !== null) {
      <span class="ring"><app-progress-ring [value]="(score() ?? 0) / 100" [stroke]="4" [tip]="false" /></span>
    }
    <span class="art">
      @if (image() && !broken()) {
        <img [src]="image()" alt="" draggable="false" [class.tall]="tall()" (load)="tall.set(isTall($event))" (error)="broken.set(true)" />
      } @else {
        <app-icon name="gem" [size]="30" />
      }
    </span>
    @if (plate()) {
      <span class="plate">{{ plate() }}</span>
    }
  `,
  styleUrl: './compare-medal.component.scss',
})
export class CompareMedalComponent {
  readonly image = input('');
  readonly plate = input('');
  // 0 to 100; null = no ring.
  readonly score = input<number | null>(null);

  // Both start over with each picture.
  protected readonly tall = linkedSignal({ source: this.image, computation: () => false });
  protected readonly broken = linkedSignal({ source: this.image, computation: () => false });
  protected readonly isTall = isTall;
}
