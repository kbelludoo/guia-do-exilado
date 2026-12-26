import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { LogWatcherService } from '../background/log-watcher.service';
import { refusedKey } from './help-hotkeys';
import { HelpNavService } from './help-nav.service';

export type Tone = 'ok' | 'bad' | 'wait';

interface StatusFix {
  flow?: string;
  route?: string;
  // Goes to the first key Windows refused.
  conflict?: true;
}

export interface StatusItem {
  id: string;
  tone: Tone;
  text: string;
  params?: Record<string, string>;
  fix?: StatusFix;
}

@Injectable()
export class HelpStatusService {
  private cfg = inject(ConfigService);
  private log = inject(LogWatcherService);
  private nav = inject(HelpNavService);
  private readonly tradeLoggedIn = signal<boolean | null>(null);

  readonly items = computed<StatusItem[]>(() => [this.game(), this.campaign(), this.hotkeys(), ...this.trade()]);

  readonly summary = computed<{ tone: Tone; text: string; params?: Record<string, string> }>(() => {
    const list = this.items();
    const bad = list.find((s) => s.tone === 'bad');
    if (bad) return { tone: 'bad', text: bad.text, params: bad.params };
    if (list.some((s) => s.tone === 'wait')) return { tone: 'wait', text: 'help.st.checking' };
    return { tone: 'ok', text: 'help.st.allOk' };
  });

  constructor() {
    void bridge.price
      .authStatus()
      .then((r) => this.tradeLoggedIn.set(r.ok ? r.data.loggedIn : false))
      .catch(() => this.tradeLoggedIn.set(false));
  }

  resolve(f: StatusFix): void {
    if (f.route) this.nav.open(f.route);
    else if (f.flow) this.nav.fix(f.flow);
    else if (f.conflict) this.nav.keys('refused');
  }

  private game(): StatusItem {
    const env = this.log.env();
    if (env.gameElevated) return { id: 'game', tone: 'bad', text: 'help.st.admin', fix: { flow: 'keys' } };
    if (env.gameMissing) return { id: 'game', tone: 'bad', text: 'help.st.noGame' };
    return { id: 'game', tone: 'ok', text: 'help.st.game' };
  }

  private campaign(): StatusItem {
    const status = this.log.status();
    if (status === 'ok') return { id: 'log', tone: 'ok', text: 'help.st.log' };
    if (status === 'waiting') return { id: 'log', tone: 'wait', text: 'help.st.logWait' };
    return { id: 'log', tone: 'bad', text: 'help.st.noLog', fix: { route: '/configuracoes?s=game' } };
  }

  private hotkeys(): StatusItem {
    const refused = this.log.env().hotkeyConflicts ?? [];
    const { route } = refusedKey(this.cfg.config().hotkeys, refused);
    if (refused.length) return { id: 'keys', tone: 'bad', text: 'help.st.conflict', params: { k: refused.join(', ') }, fix: route ? { route } : { conflict: true } };
    return { id: 'keys', tone: 'ok', text: 'help.st.keys' };
  }

  private trade(): StatusItem[] {
    if (!this.cfg.config().price.enabled) return [];
    const t = this.tradeLoggedIn();
    if (t === null) return [{ id: 'trade', tone: 'wait', text: 'help.st.tradeWait' }];
    if (t) return [{ id: 'trade', tone: 'ok', text: 'help.st.trade' }];
    return [{ id: 'trade', tone: 'bad', text: 'help.st.noTrade', fix: { route: '/configuracoes?s=price' } }];
  }
}
