import { Injectable, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { buildDicts, buildNameMap, buildStatMap, buildStatTexts, isPtItemText, translateItemText, type PtDicts } from '../../parser/item-lang';
import { buildGameDicts, type GameDicts } from '../../parser/item-lang-game';

// The dictionaries load only the first time a Portuguese item shows up.
@Injectable({ providedIn: 'root' })
export class ItemLangService {
  readonly ready = signal(false);
  // The site's protection asked for a check before giving the Portuguese lists.
  readonly blocked = signal(false);
  private dicts: PtDicts | null = null;
  private game: GameDicts | null = null;
  private loading: Promise<string | null> | null = null;

  load(): Promise<string | null> {
    if (this.dicts) return Promise.resolve(null);
    this.loading ??= this.doLoad().finally(() => (this.loading = null));
    return this.loading;
  }

  private async doLoad(): Promise<string | null> {
    const [en, pt, names] = await Promise.all([
      bridge.price.data(),
      bridge.price.statsPt(),
      fetch('data/names-pt.json')
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    this.blocked.set(!pt.ok && pt.code === 'blocked');
    if (!en.ok) return en.error;
    if (!pt.ok) return pt.error;
    // The names ship with the app: if missing, item and base names would silently stay untranslated.
    if (!names || typeof names !== 'object') return 'names-pt.json';
    const tradeNames = buildNameMap(en.data.items as never, pt.data.items as never, en.data.static as never, pt.data.static as never);
    this.dicts = { ...buildDicts(names, buildStatMap(pt.data.stats as never, en.data.stats as never), tradeNames), byId: buildStatTexts(pt.data.stats as never, en.data.stats as never) };
    this.ready.set(true);
    return null;
  }

  isPt(raw: string): boolean {
    return isPtItemText(raw);
  }

  gameDicts(): GameDicts | null {
    if (!this.dicts) return null;
    return (this.game ??= buildGameDicts(this.dicts));
  }

  translate(raw: string): string {
    this.ready(); // re-read inside a computed when the dictionaries arrive
    return this.dicts && isPtItemText(raw) ? translateItemText(raw, this.dicts) : raw;
  }
}
