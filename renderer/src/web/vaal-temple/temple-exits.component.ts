import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { paths } from './temple-engine';
import { TempleNames } from './temple-names.service';
import { TempleRoomIconComponent } from './temple-room-icon.component';

@Component({
  selector: 'app-temple-exits',
  imports: [TPipe, TempleRoomIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="exits" role="group" [attr.aria-label]="'temple.exits' | t">
      @for (m of options(); track m) {
        <button type="button" [class.on]="value() === m" [attr.aria-pressed]="value() === m" [title]="names.exits(m)" [attr.aria-label]="names.exits(m)" (click)="pick.emit(m)">
          <app-temple-room-icon room="path" [mask]="m" [size]="30" />
        </button>
      }
    </div>
  `,
  styles: `
    .exits {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    button {
      padding: 1px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: #171513;
      line-height: 0;
      cursor: pointer;
      &:hover {
        border-color: var(--copper-dim);
      }
      &:focus-visible {
        outline: 2px solid var(--copper);
      }
      &.on {
        border-color: var(--copper);
        background: #3a2416;
      }
    }
  `,
})
export class TempleExitsComponent {
  protected readonly names = inject(TempleNames);
  readonly value = input<number | null>(null);
  readonly options = input<readonly number[]>([...paths].reverse());
  readonly pick = output<number>();
}
