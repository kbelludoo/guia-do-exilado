import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { EXIT_SIDES, roomArt } from './temple-art';
import type { RoomId } from './temple-types';

@Component({
  selector: 'app-temple-room-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (room() === 'path') {
      <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 40 40" aria-hidden="true">
        @for (a of arms(); track $index) {
          <line x1="20" y1="20" [attr.x2]="20 + a[1] * 30" [attr.y2]="20 + a[2] * 26" />
        }
      </svg>
    } @else {
      <img [src]="art()" [width]="size()" [height]="size()" alt="" />
    }
  `,
  styles: `
    :host {
      display: inline-grid;
      flex: none;
      line-height: 0;
    }
    line {
      stroke: #b98a55;
      stroke-width: 7;
      stroke-linecap: round;
    }
    img {
      object-fit: contain;
    }
  `,
})
export class TempleRoomIconComponent {
  readonly room = input.required<RoomId>();
  readonly mask = input(15);
  readonly size = input(34);
  protected readonly art = computed(() => roomArt(this.room()));
  protected readonly arms = computed(() => EXIT_SIDES.filter(([bit]) => this.mask() & bit));
}
