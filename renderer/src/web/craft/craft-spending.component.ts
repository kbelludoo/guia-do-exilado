import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { ClickOutsideDirective } from '../ui/click-outside.directive';
import { IconComponent } from '../ui/icon.component';
import { CraftDataService } from './craft-data.service';
import { OMENS, essenceType } from './craft-engine';
import { CraftPriceComponent } from './craft-price.component';
import { CraftState } from './craft.state';

@Component({
  selector: 'app-craft-spending',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, ClickOutsideDirective, CraftPriceComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './craft-spending.component.html',
  styleUrls: ['./shared.scss', './craft-spending.component.scss'],
})
export class CraftSpendingComponent {
  private readonly cd = inject(CraftDataService);
  private readonly game = inject(DataService);
  protected readonly state = inject(CraftState);

  protected readonly usedList = computed(() => {
    const u = this.state.used();
    const mats = new Map<string, string>();
    for (const m of this.state.allMats()) mats.set(m.id, m.name);
    for (const o of OMENS) mats.set(o.id, o.name);
    this.cd.info();
    return Object.entries(u)
      .map(([id, n]) => {
        const name = mats.get(id) ?? id;
        const ex = this.cd.info1(name)?.ex ?? null;
        return { id, n, name, shown: this.game.gameName(name, 'items'), icon: this.cd.iconAny([name, essenceType(name)]), ex, total: ex === null ? null : ex * n };
      })
      .sort((a, b) => b.n - a.n);
  });

  protected readonly usedCount = computed(() => this.usedList().reduce((s, x) => s + x.n, 0));
  protected readonly totalEx = computed(() => this.usedList().reduce((s, x) => s + (x.total ?? 0), 0));

  protected readonly totalDiv = computed(() => {
    const r = this.cd.exPerDivine();
    return r ? this.totalEx() / r : 0;
  });
}
