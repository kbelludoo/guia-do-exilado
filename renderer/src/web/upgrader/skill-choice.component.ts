import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { PobService } from '../background/pob.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent } from '../ui/select.component';
import { UpgraderSkillService } from './upgrader-skill.service';

@Component({
  selector: 'app-skill-choice',
  imports: [TPipe, IconComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (skill.mute()) {
      <p class="note" role="status"><app-icon name="info" [size]="15" /> {{ warning() | t }}</p>
    }
    @if (skill.loading()) {
      <p class="wait" role="status"><span class="spin"></span> {{ 'upg.skill.loading' | t }}</p>
    } @else if (skill.failed()) {
      <p class="wait">
        {{ 'upg.skill.fail' | t }} <button type="button" class="link-btn" (click)="skill.retry()">{{ 'upg.retry' | t }}</button>
      </p>
    } @else if (skill.options().length) {
      <div class="set">
        @if (!skill.mute()) {
          <span>{{ 'upg.skill.label' | t }}</span>
        }
        <app-select
          [options]="skill.options()"
          [value]="skill.chosen()"
          [sort]="false"
          [disabled]="pob.busy()"
          [placeholder]="'upg.skill.pick' | t"
          [label]="'upg.skill.label' | t"
          (valueChange)="skill.choose($any($event))"
        />
      </div>
    }
  `,
  styleUrl: './skill-choice.component.scss',
})
export class SkillChoiceComponent {
  protected readonly pob = inject(PobService);
  protected readonly skill = inject(UpgraderSkillService);

  protected readonly warning = computed(() => {
    if (this.skill.none()) return 'upg.skill.none';
    return this.skill.chosen() ? 'upg.skill.other' : 'upg.skill.warn';
  });
}
