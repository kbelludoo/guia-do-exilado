// The search itself keeps using the English texts; only what is shown changes.
import { Injectable, Pipe, computed, inject, type PipeTransform } from '@angular/core';
import { gameProp, gameStat, type GameDicts } from '../../parser/item-lang-game';
import { DataService } from '../background/data.service';
import { ItemLangService } from '../item-check/item-lang.service';
import type { StatFilter } from './filters/interfaces';
import type { TipItem, TipLine } from './trade/price-tip';

const MAX_CACHED = 2000;

const TIP_STATES: Record<string, string> = { Corrupted: 'corrupted', 'Twice Corrupted': 'twiceCorrupted', Sanctified: 'sanctified', Mirrored: 'mirrored', Unidentified: 'unidentified' };
const TIP_MODS = new Set(['enchant', 'rune', 'implicit', 'fractured', 'desecrated', 'explicit', 'crafted']);
// The Portuguese client writes For/Des/Int.
const REQ_WORDS: Record<string, string> = { Level: 'Nível', Str: 'For', Dex: 'Des', Int: 'Int' };

@Injectable({ providedIn: 'root' })
export class GameTextService {
  private readonly lang = inject(ItemLangService);
  private readonly data = inject(DataService);

  readonly pt = computed(() => this.data.namesMode() === 'pt');
  // Loaded with the first Portuguese item, or with `prepare()`.
  private readonly dicts = computed(() => (this.pt() && this.lang.ready() ? this.lang.gameDicts() : null));
  private readonly cache = new Map<string, string>();
  private cacheOf: GameDicts | null = null;

  prepare(): void {
    if (this.pt()) void this.lang.load();
  }

  filter(s: StatFilter): string {
    return s.kind === 'stat' ? this.stat(s.text, s.tradeId || undefined) : this.prop(s.text);
  }

  stat(text: string, tradeId?: string): string {
    const g = this.dicts();
    if (!g) return text;
    // The "game" pipe runs on every screen update: each text is worked out once per set of lists.
    if (this.cacheOf !== g) {
      this.cache.clear();
      this.cacheOf = g;
    }
    const key = (tradeId ?? '') + '|' + text;
    let done = this.cache.get(key);
    if (done === undefined) {
      if (this.cache.size > MAX_CACHED) this.cache.clear();
      // Some Portuguese texts of the trade site start with an invisible filler letter.
      done = gameStat(text, tradeId, g).replace(/\u3164/g, '');
      this.cache.set(key, done);
    }
    return done;
  }

  prop(text: string): string {
    const g = this.dicts();
    return g ? gameProp(text, g) : text;
  }

  label(en: string): string {
    const g = this.dicts();
    return (g && g.labels.get(en.trim())) || en;
  }

  // Description and flavour text have no Portuguese version in the lists and stay in English.
  tip(t: TipItem | null): TipItem | null {
    if (!t || !this.pt()) return t;
    const line = (l: TipLine): TipLine => {
      if (TIP_MODS.has(l.kind)) return { ...l, text: this.stat(l.text) };
      if (l.kind === 'state') return { ...l, text: TIP_STATES[l.text] ? this.data.term(TIP_STATES[l.text]) : l.text };
      const label = l.label ? l.label.replace(/^(\s*)(.*?)(:?\s*)$/, (_m, a: string, b: string, c: string) => a + this.label(b) + c) : l.label;
      if (l.kind === 'req') return { ...l, label, text: l.text.replace(/\b(Level|Str|Dex|Int)\b/g, (w) => REQ_WORDS[w] ?? w) };
      if (l.kind === 'socket') return { ...l, label, text: l.text.replace(/\((.+)\)$/, (_m, list: string) => '(' + list.split(', ').map((n) => this.name(n)).join(', ') + ')') };
      return { ...l, label };
    };
    return { ...t, title: t.title.map((n) => this.name(n)), sections: t.sections.map((sec) => sec.map(line)) };
  }

  name(en: string | null | undefined): string {
    if (!en) return en ?? '';
    if (!this.pt()) return en;
    const tier = /^Waystone(?: \(Tier (\d+)\))?$/.exec(en);
    if (tier) return this.data.term('waystone') + (tier[1] ? ` (Nível ${tier[1]})` : '');
    // The category label is the class in the singular ("Boot" for "Boots").
    return this.data.ptName(en) ?? this.dicts()?.names.get(en) ?? this.data.ptName(en + 's', 'classes') ?? en;
  }
}

// Not pure: follows the game language and the lists arriving.
@Pipe({ name: 'game', pure: false })
export class GamePipe implements PipeTransform {
  private readonly game = inject(GameTextService);
  transform(text: string | null | undefined, kind: 'name' | 'stat' = 'name'): string {
    return kind === 'stat' ? this.game.stat(text ?? '') : this.game.name(text);
  }
}
