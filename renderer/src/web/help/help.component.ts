import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { HELP_EN } from './help-content.en';
import { HELP_PT } from './help-content.pt';
import { HelpFixComponent } from './help-fix.component';
import { HelpHomeComponent } from './help-home.component';
import { HelpKeysComponent } from './help-keys.component';
import { HelpKeysService } from './help-keys.service';
import { HelpListComponent } from './help-list.component';
import { HelpNavService } from './help-nav.service';
import { MIN_QUERY, searchHelp, type HelpHit } from './help-search';
import { HelpStatusComponent } from './help-status.component';
import { HelpStatusService } from './help-status.service';
import { HelpTopicComponent } from './help-topic.component';
import { listOf } from './help-topics';
import { HelpWelcomeComponent } from './help-welcome.component';

@Component({
  selector: 'app-help',
  imports: [TPipe, IconComponent, HelpHomeComponent, HelpKeysComponent, HelpListComponent, HelpTopicComponent, HelpFixComponent, HelpStatusComponent, HelpWelcomeComponent],
  providers: [HelpNavService, HelpKeysService, HelpStatusService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './help.component.html',
  styleUrl: './help.component.scss',
})
export class HelpComponent {
  private i18n = inject(I18n);
  private cfg = inject(ConfigService);
  protected readonly nav = inject(HelpNavService);
  protected readonly listOf = listOf;

  protected readonly sections = computed(() => (this.i18n.lang() === 'en' ? HELP_EN : HELP_PT));
  protected readonly showWelcome = computed(() => this.cfg.loaded() && !this.cfg.config().ui.welcomed);
  protected readonly searching = computed(() => this.nav.query().trim().length >= MIN_QUERY);
  protected readonly hits = computed(() =>
    searchHelp(this.nav.query(), {
      t: (k) => this.i18n.t(k),
      hotkeys: this.cfg.config().hotkeys,
      keyText: (id) => (this.cfg.config().hotkeys as unknown as Record<string, string>)[id] || this.i18n.t('help.unset'),
      sections: this.sections(),
    }),
  );

  // The page scrolls inside this element: each view starts at its top.
  private readonly place = computed(() => {
    const target = this.nav.target();
    return target.view + (target.view === 'topic' ? target.id : '') + this.searching();
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const injector = inject(Injector);
    effect(() => {
      this.place();
      host.scrollTo({ top: 0 });
    });
    effect(() => {
      this.nav.target();
      this.searching();
      // The clicked button left with the old view; without this the keyboard goes back to the top of the window.
      afterNextRender(() => document.activeElement === document.body && host.querySelector<HTMLElement>('.help-page')?.focus({ preventScroll: true }), { injector });
    });
  }

  protected openHit(h: HelpHit): void {
    if (h.key) this.nav.keys(h.key);
    else if (h.topic) this.nav.topic(h.topic);
    else if (h.flow) this.nav.fix(h.flow);
    else if (h.route) this.nav.open(h.route);
  }

  protected closeWelcome(): void {
    this.cfg.patch('ui', { welcomed: true });
  }
}
