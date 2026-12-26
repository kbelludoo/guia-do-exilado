import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { HelpDemoComponent } from './help-demo.component';
import { HelpNavService } from './help-nav.service';
import { HelpRichComponent } from './help-rich.component';
import type { HelpBlock, HelpSection } from './help-types';

type GotoBlock = Extract<HelpBlock, { t: 'goto' }>;

@Component({
  selector: 'app-help-article',
  imports: [TPipe, IconComponent, HelpDemoComponent, HelpRichComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './help-article.component.html',
  styleUrls: ['./shared.scss', './help-article.component.scss'],
})
export class HelpArticleComponent {
  protected readonly nav = inject(HelpNavService);
  readonly section = input.required<HelpSection>();
  // The buttons that open the screen sit beside the title instead of at the end of the text.
  protected readonly gotos = computed(() => this.section().blocks.filter((b): b is GotoBlock => b.t === 'goto'));
  protected readonly blocks = computed(() => this.section().blocks.filter((b) => b.t !== 'goto'));
}
