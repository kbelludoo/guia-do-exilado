import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import type { GearSlot } from './gear-slots';
import { UpgraderGearService } from './upgrader-gear.service';

@Component({
  selector: 'button[app-gear-slot]',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    type: 'button',
    '[class]': "'r-' + (slot().item?.rarity ?? 'none')",
    '[class.on]': 'on()',
    '[attr.aria-pressed]': 'on()',
    '[attr.aria-label]': 'text()',
    '[title]': 'text()',
  },
  template: `
    @if (image()) {
      <img [src]="image()" alt="" />
    } @else {
      <app-icon [name]="gear.icon(slot())" [size]="22" [stroke]="1.4" />
    }
  `,
  styles: `
    :host {
      position: relative;
      display: grid;
      place-items: center;
      min-width: 0;
      padding: 0;
      border: 1px solid #3a3129;
      border-radius: 5px;
      background: radial-gradient(circle at 50% 45%, rgba(60, 52, 44, 0.55), rgba(8, 7, 6, 0.9));
      box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.8);
      color: rgba(201, 138, 82, 0.4);
      cursor: pointer;
      transition:
        border-color 0.15s,
        box-shadow 0.15s;
    }
    img {
      position: absolute;
      inset: 4%;
      width: 92%;
      height: 92%;
      object-fit: contain;
      filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.8));
    }
    :host(.r-magic) {
      border-color: #3d4a7a;
    }
    :host(.r-rare) {
      border-color: #6b5a2c;
    }
    :host(.r-unique) {
      border-color: #7a4a24;
    }
    :host(:hover:not(:disabled)) {
      border-color: var(--copper);
    }
    :host(:focus-visible) {
      outline: 2px solid var(--copper);
      outline-offset: 2px;
    }
    :host(.on) {
      border-color: var(--copper-2);
      box-shadow:
        0 0 0 2px rgba(201, 138, 82, 0.45),
        0 0 22px rgba(227, 120, 50, 0.35),
        inset 0 0 18px rgba(0, 0, 0, 0.8);
    }
    :host(:disabled) {
      opacity: 0.3;
      cursor: default;
    }
  `,
})
export class GearSlotComponent {
  protected readonly gear = inject(UpgraderGearService);
  readonly slot = input.required<GearSlot>();
  readonly on = input(false);
  protected readonly image = computed(() => this.gear.image(this.slot()));
  protected readonly text = computed(() => `${this.gear.label(this.slot())}: ${this.gear.name(this.slot())}`);
}
