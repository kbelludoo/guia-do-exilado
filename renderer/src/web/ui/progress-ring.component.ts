import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { progressArc } from './progress-arc';

@Component({
  selector: 'app-progress-ring',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle class="track" cx="50" cy="50" r="45" [attr.stroke-width]="stroke()" />
      <circle class="arc" cx="50" cy="50" r="45" [attr.stroke-width]="stroke()" [attr.stroke-dasharray]="arc().dash" transform="rotate(-90 50 50)" />
      @if (tip() && arc().tip; as p) {
        <circle class="tip" [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="stroke() * 0.7" />
      }
    </svg>
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    svg {
      display: block;
      width: 100%;
      height: 100%;
      fill: none;
    }
    .track {
      stroke: var(--track, #2e241b);
    }
    .arc {
      stroke: var(--ring, #d08a4e);
    }
    .tip {
      fill: #ffd3a0;
    }
  `,
})
export class ProgressRingComponent {
  // 0 to 1.
  readonly value = input(0);
  readonly stroke = input(7);
  readonly tip = input(true);
  protected readonly arc = computed(() => progressArc(this.value()));
}
