import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'app-lootfilter-help',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <h2>{{ 'lf.help.stepsTitle' | t }}</h2>
      <ol>
        @for (n of steps; track n) {
          <li>{{ 'lf.help.step' + n | t }}</li>
        }
      </ol>
      <p>{{ 'lf.help.undo' | t }}</p>
    </section>
    <section class="card">
      <h2>{{ 'lf.help.syncTitle' | t }}</h2>
      @for (n of sync; track n) {
        <p>{{ 'lf.help.sync' + n | t }}</p>
      }
      <p class="note"><app-icon name="info" [size]="18" /><span>{{ 'lf.help.important' | t }}</span></p>
    </section>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: start;
      gap: var(--space-md);
    }
    .card {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      margin: 0;
      padding: var(--space-md) var(--space-lg) var(--space-lg);
      color: var(--text-2);
      font-size: var(--fs-md);
      line-height: 1.5;
    }
    h2 {
      margin: 0;
      color: var(--copper-2);
      font-family: var(--font-title);
      font-size: var(--fs-lg);
      font-weight: 600;
    }
    p,
    ol {
      margin: 0;
    }
    ol {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
      padding: 0;
      list-style: none;
      counter-reset: step;
    }
    li {
      display: flex;
      gap: 12px;
      counter-increment: step;
      &::before {
        content: counter(step);
        flex: none;
        display: grid;
        place-items: center;
        width: 26px;
        height: 26px;
        border: 1px solid var(--copper-dim);
        border-radius: 50%;
        color: var(--copper-2);
        font-weight: 600;
      }
    }
    .note {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      color: var(--copper-2);
    }
  `,
})
export class LootfilterHelpComponent {
  protected readonly steps = [1, 2, 3, 4];
  protected readonly sync = [1, 2, 3, 4];
}
