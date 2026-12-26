import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { knownSection, type Section } from './settings-sections';

const SECTION_KEY = 'gde.settings.section';

@Injectable()
export class SettingsState {
  private cfg = inject(ConfigService);

  readonly section = signal<Section>(this.savedSection());
  readonly query = signal('');
  readonly searching = computed(() => this.query().trim().length > 0);

  c() {
    return this.cfg.config();
  }

  patchBool(section: 'updates' | 'window' | 'hud' | 'itemInfo' | 'mapInfo' | 'price' | 'pob' | 'layouts' | 'gems' | 'tree' | 'stash' | 'runes' | 'follow' | 'castles' | 'tradeRequests', key: string, ev: Event): void {
    this.cfg.patch(section, { [key]: (ev.target as HTMLInputElement).checked } as never);
  }

  go(id: Section): void {
    this.query.set('');
    this.section.set(id);
    try {
      localStorage.setItem(SECTION_KEY, id);
    } catch {
      /* no storage: it just does not remember the section */
    }
  }

  openUrl(url: string): void {
    void bridge.files.openExternal(url);
  }

  private savedSection(): Section {
    try {
      const v = knownSection(/[?&]s=([a-z]+)/.exec(location.hash)?.[1] ?? localStorage.getItem(SECTION_KEY));
      if (v) return v;
    } catch {
      /* ignore */
    }
    return 'interface';
  }
}
