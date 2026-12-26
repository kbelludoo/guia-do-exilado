import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { TempleBoardComponent } from './temple-board.component';
import { TempleBonusesComponent } from './temple-bonuses.component';
import { TempleChecksComponent } from './temple-checks.component';
import { coord } from './temple-engine';
import { TempleGoalsComponent } from './temple-goals.component';
import { TempleInfoComponent } from './temple-info.component';
import { TempleNames } from './temple-names.service';
import { TemplePaletteComponent } from './temple-palette.component';
import { TempleSwitchComponent } from './temple-switch.component';
import { TempleStore } from './temple.store';

@Component({
  selector: 'app-temple-build',
  imports: [TPipe, IconComponent, TempleBoardComponent, TempleBonusesComponent, TempleChecksComponent, TempleGoalsComponent, TempleInfoComponent, TemplePaletteComponent, TempleSwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './temple-build.component.html',
  styleUrls: ['./temple-shared.scss', './temple-layout.scss'],
})
export class TempleBuildComponent {
  protected readonly store = inject(TempleStore);
  private readonly names = inject(TempleNames);
  protected readonly cell = computed(() => {
    const i = this.store.selected();
    return i === null ? null : this.store.board()[i];
  });
  protected readonly room = computed(() => this.cell()?.id ?? this.store.brush());
  protected readonly used = computed(() => this.store.board().filter(Boolean).length);
  protected readonly stepName = computed(() => {
    const s = this.store.steps()?.[this.store.step() - 1];
    return s ? { a: this.names.room(s.card.id), at: coord(s.i) } : null;
  });

  protected slide(ev: Event): void {
    this.store.setStep(Number((ev.target as HTMLInputElement).value));
  }
}
