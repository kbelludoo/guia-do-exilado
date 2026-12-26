import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { HelpNavService } from './help-nav.service';
import { GAME_TOPICS } from './help-topics';
import type { HelpSection } from './help-types';

// Every subject of one door ("Use the app" or "Learn the game"), one per line.
@Component({
  selector: 'app-help-list',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card panel">
      <header><h3>{{ 'help.' + kind() | t }}</h3></header>
      <div class="zebra">
        @for (r of rows(); track r.id) {
          <button type="button" (click)="nav.topic(r.id)">
            <span class="pic" [class.portrait]="r.portrait">
              @if (r.img) {
                <img [src]="r.img" alt="" />
              } @else {
                <app-icon [name]="r.icon" [size]="21" />
              }
            </span>
            <span class="tx">
              <b>{{ r.title }}</b>
              <small>{{ r.text }}</small>
            </span>
            <i aria-hidden="true">›</i>
          </button>
        }
      </div>
    </section>
  `,
  styleUrls: ['./shared.scss', './help-list.component.scss'],
})
export class HelpListComponent {
  private readonly i18n = inject(I18n);
  protected readonly nav = inject(HelpNavService);
  readonly kind = input.required<'app' | 'game'>();
  readonly sections = input.required<readonly HelpSection[]>();

  protected readonly rows = computed(() =>
    this.kind() === 'app'
      ? this.sections().map((s) => ({ id: s.id, icon: s.icon, img: '', portrait: false, title: s.title, text: s.short }))
      : GAME_TOPICS.map((g) => ({ id: g.id, icon: '', img: g.img, portrait: !!g.portrait, title: this.i18n.t('start2.topic.' + g.id), text: this.i18n.t('help.game.' + g.id) })),
  );
}
