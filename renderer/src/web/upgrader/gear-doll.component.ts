import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DOLL_AREA } from '../builds/follow/follow-doll-layout';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { GearSlotComponent } from './gear-slot.component';
import { UpgradeSearchService } from './upgrade-search.service';
import { UpgraderGearService } from './upgrader-gear.service';

@Component({
  selector: 'app-gear-doll',
  imports: [TPipe, IconComponent, GearSlotComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (gear.loading()) {
      <p class="wait-line" role="status">{{ 'busy.loading' | t }}</p>
    }
    <div class="box" role="group" [attr.aria-label]="'upg.gear' | t">
      <div class="doll">
        @for (s of worn(); track s.key) {
          <button app-gear-slot [style.grid-area]="area[s.slot]" [slot]="s" [on]="s.key === search.selectedKey()" (click)="gear.pick(s)"></button>
        }
      </div>
      <div class="belt">
        @for (s of belt(); track s.key) {
          <button app-gear-slot [class.fl]="s.kind === 'flask'" [slot]="s" [on]="s.key === search.selectedKey()" (click)="gear.pick(s)"></button>
        }
      </div>
    </div>
    @if (gear.jewels().length) {
      <div class="jewels">
        <span>{{ 'upg.jewels' | t }}</span>
        @for (s of gear.jewels(); track s.key) {
          <button type="button" [class.on]="s.key === search.selectedKey()" [class.free]="!s.item" [attr.aria-pressed]="s.key === search.selectedKey()" [title]="gear.name(s)" (click)="gear.pick(s)">
            <app-icon name="diamond" [size]="13" /> {{ gear.label(s) }}
          </button>
        }
      </div>
    }
  `,
  styleUrl: './gear-doll.component.scss',
})
export class GearDollComponent {
  protected readonly gear = inject(UpgraderGearService);
  protected readonly search = inject(UpgradeSearchService);
  protected readonly area = DOLL_AREA;
  protected readonly worn = computed(() => this.gear.slots().filter((s) => s.kind === 'gear'));
  // Flask, charms, flask: like the game.
  protected readonly belt = computed(() => {
    const flasks = this.gear.slots().filter((s) => s.kind === 'flask');
    return [...flasks.slice(0, 1), ...this.gear.slots().filter((s) => s.kind === 'charm'), ...flasks.slice(1)];
  });
}
