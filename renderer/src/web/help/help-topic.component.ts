import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { SlideIndicatorDirective } from '../ui/slide-indicator.directive';
import { HelpArticleComponent } from './help-article.component';
import { HelpGameComponent } from './help-game.component';
import { HelpNavService } from './help-nav.service';
import { GAME_TOPICS } from './help-topics';
import type { HelpSection } from './help-types';

// One subject open, with every other one a click away in the list.
@Component({
  selector: 'app-help-topic',
  imports: [TPipe, IconComponent, SlideIndicatorDirective, HelpArticleComponent, HelpGameComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="card list" appSlideInd=".on" slideAxis="y" [attr.aria-label]="'nav.help' | t">
      <h3>{{ 'help.game' | t }}</h3>
      @for (g of game; track g.id) {
        <button type="button" [class.on]="id() === g.id" [attr.aria-current]="id() === g.id ? 'page' : null" (click)="nav.topic(g.id)">
          <span class="pic" [class.portrait]="g.portrait"><img [src]="g.img" alt="" /></span>{{ 'start2.topic.' + g.id | t }}
        </button>
      }
      <h3>{{ 'help.app' | t }}</h3>
      @for (s of sections(); track s.id) {
        <button type="button" [class.on]="id() === s.id" [attr.aria-current]="id() === s.id ? 'page' : null" (click)="nav.topic(s.id)">
          <span class="pic"><app-icon [name]="s.icon" [size]="18" /></span>{{ s.title }}
        </button>
      }
    </nav>
    @if (section(); as s) {
      <app-help-article [section]="s" />
    } @else {
      <app-help-game [topic]="id()" />
    }
  `,
  styleUrl: './help-topic.component.scss',
})
export class HelpTopicComponent {
  protected readonly nav = inject(HelpNavService);
  readonly id = input.required<string>();
  readonly sections = input.required<readonly HelpSection[]>();
  protected readonly game = GAME_TOPICS;
  protected readonly section = computed(() => this.sections().find((s) => s.id === this.id()));
}
