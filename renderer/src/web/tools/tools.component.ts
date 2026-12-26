import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, type RouterStateSnapshot } from '@angular/router';
import { CraftDataService } from '../craft/craft-data.service';
import { MacrosComponent } from '../macros/macros.component';
import { AlarmsComponent } from '../alarms/alarms.component';
import { CraftComponent } from '../craft/craft.component';
import { NotesComponent } from '../notes/notes.component';
// --- slot: anoints --- (import the Anoints tab component here and add it to `imports`)
import { AnointsComponent } from '../anoints/anoints.component';
// --- slot: live ---
import { LiveSearchComponent } from '../live-search/live-search.component';
import { ClassWheelComponent } from '../class-wheel/class-wheel.component';
import { type Tab, staysOnMacros, tabOf } from './tool-tabs';

@Component({
  selector: 'app-tools',
  imports: [AlarmsComponent, CraftComponent, NotesComponent, MacrosComponent, AnointsComponent, LiveSearchComponent, ClassWheelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tools.component.html',
  styleUrl: './tools.component.scss',
})
export class ToolsComponent {
  protected readonly tab = signal<Tab>('macros');
  private readonly macros = viewChild(MacrosComponent);

  constructor() {
    const router = inject(Router);
    // Craft icons and prices start loading here (Craft is usually the next tab).
    inject(CraftDataService).loadPrices();
    inject(ActivatedRoute)
      .queryParamMap.pipe(takeUntilDestroyed(inject(DestroyRef)))
      .subscribe((p) => {
        const t = p.get('tab');
        // Old ?tab=pob links go to the Upgrader tab, keeping ?sub=.
        if (t === 'pob') {
          const sub = p.get('sub');
          void router.navigate(['/upgrader'], { queryParams: sub ? { sub } : {}, replaceUrl: true });
          return;
        }
        this.tab.set(tabOf(t));
      });
  }

  // An edited macro is only lost if the player agrees; staying on Macros asks nothing.
  mayLeave(next: RouterStateSnapshot): boolean {
    return staysOnMacros(next.url, next.root.queryParamMap.get('tab')) || (this.macros()?.mayLeave() ?? true);
  }
}
