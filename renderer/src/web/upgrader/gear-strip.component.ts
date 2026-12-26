import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { GearSlotComponent } from './gear-slot.component';
import type { GearSlot } from './gear-slots';
import { UpgradeSearchService } from './upgrade-search.service';
import { UpgraderGearService } from './upgrader-gear.service';

// Every item that can be searched or compared, in one row.
@Component({
  selector: 'app-gear-strip',
  imports: [TPipe, GearSlotComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div role="group" [attr.aria-label]="'upg.gear.hint' | t">
      @for (s of slots(); track s.key) {
        <button app-gear-slot [slot]="s" [on]="s.key === search.selectedKey()" [disabled]="!enabled(s)" (click)="gear.pick(s)"></button>
      }
    </div>
  `,
  styles: `
    div {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    button {
      width: 56px;
      height: 62px;
    }
  `,
})
export class GearStripComponent {
  protected readonly gear = inject(UpgraderGearService);
  protected readonly search = inject(UpgradeSearchService);
  // PoB2 slots that can be picked; empty = all.
  readonly only = input<readonly string[]>([]);
  protected readonly slots = computed(() => this.gear.slots().filter((s) => s.kind !== 'flask'));

  protected enabled(s: GearSlot): boolean {
    return !this.only().length || this.only().includes(s.slotName);
  }
}
