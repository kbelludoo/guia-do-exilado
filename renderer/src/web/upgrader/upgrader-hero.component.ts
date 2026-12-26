import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { DataService } from '../background/data.service';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { CharacterService } from '../my-character/character.service';
import { IconComponent } from '../ui/icon.component';
import { classArt } from '../ui/class-art';
import { barStats } from './pob-sheet';

@Component({
  selector: 'app-upgrader-hero',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (art(); as a) {
      <img class="art" [src]="a.src" [style.transform]="'translateY(-' + (a.faceY + 4) + '%)'" alt="" />
    }
    <div class="who">
      <h2>{{ title() }}</h2>
      <p>
        @if (character.info()?.level; as lv) {
          <b>{{ 'level.char' | t }} {{ lv }}</b> ·
        }
        {{ 'character.pastedAt' | t: { date: character.pastedDate() } }}
      </p>
      @if (character.stale(); as st) {
        <p class="old">{{ 'upg.nowLevel' | t: { now: st.now } }}</p>
      }
    </div>
    @if (pob.loadedBuild()) {
      <dl>
        @for (s of stats(); track s.key) {
          <div [class.main]="s.key === 'dps'">
            <dt>{{ s.label }}</dt>
            <dd>{{ s.value }}</dd>
          </div>
        }
      </dl>
    }
    <button type="button" class="btn renew" [class.old]="character.stale()" (click)="update.emit()">
      <app-icon name="reset" [size]="15" /> {{ 'upg.update' | t }}
    </button>
  `,
  styleUrl: './upgrader-hero.component.scss',
})
export class UpgraderHeroComponent {
  protected readonly pob = inject(PobService);
  protected readonly character = inject(CharacterService);
  private readonly data = inject(DataService);
  private readonly i18n = inject(I18n);
  readonly update = output<void>();

  private readonly ascendancy = computed(() => {
    const a = this.character.info()?.ascendancy ?? '';
    return a.toLowerCase() === 'none' ? '' : a;
  });
  protected readonly title = computed(() => {
    const name = this.ascendancy() || this.character.info()?.className;
    return name ? this.data.gameName(name, 'classes') : this.i18n.t('nav.myCharacter');
  });
  protected readonly art = computed(() => classArt(this.character.info()?.className ?? '', this.ascendancy()));
  protected readonly stats = computed(() => barStats(this.pob.loadedBuild(), this.i18n).filter((s) => s.key !== 'es' || s.value !== '0'));
}
