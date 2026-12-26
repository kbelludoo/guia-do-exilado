import { Injectable, Pipe, PipeTransform, computed, effect, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { resolveGameMarkers } from '../background/game-terms';
import type { UiLang } from '../background/models';
import { EN } from './en';
import { PT_BR } from './pt-BR';

const DICTS: Record<UiLang, Record<string, string>> = { 'pt-BR': PT_BR, en: EN };

@Injectable({ providedIn: 'root' })
export class I18n {
  private cfg = inject(ConfigService);
  private data = inject(DataService);
  readonly lang = computed<UiLang>(() => this.cfg.config().ui?.lang ?? 'pt-BR');

  readonly locale = computed(() => (this.lang() === 'en' ? 'en-US' : 'pt-BR'));

  constructor() {
    effect(() => {
      document.documentElement.lang = this.lang();
    });
  }

  t(key: string, params?: Record<string, string | number>): string {
    const dict = DICTS[this.lang()] ?? PT_BR;
    // Game terms ({g:...}, {n:...}) follow the game language; resolved before the parameters.
    let text = resolveGameMarkers(dict[key] ?? PT_BR[key] ?? key, this.data.namesMode(), this.lang(), (en) => this.data.gameName(en));
    if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
    return text;
  }

  actLabel(act: number): string {
    return this.t('act.short', { n: act });
  }
}

@Pipe({ name: 't', pure: false })
export class TPipe implements PipeTransform {
  private i18n = inject(I18n);
  transform(key: string, params?: Record<string, string | number>): string {
    return this.i18n.t(key, params);
  }
}
