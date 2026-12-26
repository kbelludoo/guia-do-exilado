import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { StepKind } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { ProgressRingComponent } from '../ui/progress-ring.component';
import { hudKindIcon } from './hud-text';

// The act's picture; its ring is the share of the campaign already done.
@Component({
  selector: 'app-hud-medal',
  imports: [IconComponent, ProgressRingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-progress-ring [value]="done()" [stroke]="5" />
    <span class="art">
      @if (act() && failed() !== act()) {
        <img [src]="'art/medal/act-' + act() + '.webp'" alt="" draggable="false" (error)="failed.set(act())" />
      }
    </span>
    <span class="kind"><app-icon [name]="icon()" [size]="17" [stroke]="2" /></span>
    @if (label()) {
      <span class="plate">{{ label() }}</span>
    }
  `,
  styleUrl: './hud-medal.component.scss',
})
export class HudMedalComponent {
  readonly act = input(0);
  readonly label = input('');
  readonly done = input(0);
  readonly kind = input<StepKind>();
  protected readonly failed = signal(0);
  protected readonly icon = computed(() => hudKindIcon(this.kind()));
}
