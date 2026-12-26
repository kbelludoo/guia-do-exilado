import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'app-pob-help',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="help">
      <p>{{ 'pob.help.what' | t }}</p>

      <h3>{{ 'pob.help.stepsTitle' | t }}</h3>
      <ol>
        @for (n of steps; track n) {
          <li>{{ 'pob.help.step' + n | t }}</li>
        }
      </ol>

      <h3>{{ 'pob.help.scoreTitle' | t }}</h3>
      @for (n of score; track n) {
        <p>{{ 'pob.help.score' + n | t }}</p>
      }

      <h3>{{ 'pob.help.tipsTitle' | t }}</h3>
      <ul>
        @for (n of tips; track n) {
          <li>{{ 'pob.help.tip' + n | t }}</li>
        }
      </ul>

      <p class="note"><app-icon name="info" [size]="18" /><span>{{ 'pob.help.important' | t }}</span></p>
    </section>
  `,
  styles: `
    .help {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      color: var(--text-2);
      font-size: var(--fs-md);
      line-height: 1.6;
    }
    h3 {
      margin: var(--space-md) 0 0;
      font-family: var(--font-title);
      font-size: var(--fs-lg);
      font-weight: 400;
      color: var(--copper-2);
    }
    p,
    ol,
    ul {
      margin: 0;
    }
    ol,
    ul {
      display: flex;
      flex-direction: column;
      gap: var(--space-xs);
      padding-left: 1.4rem;
    }
    .note {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      padding: var(--space-sm) var(--space-md);
      border-left: 3px solid var(--copper);
      background: var(--panel-2);
      color: var(--text);
    }
  `,
})
export class PobHelpComponent {
  protected readonly steps = ['1', '2', 'skill', '3', '4', '5'];
  protected readonly score = [1, 2];
  protected readonly tips = [1, 2];
}
