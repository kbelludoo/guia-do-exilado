import { Injectable, inject, signal } from '@angular/core';
import { tradeSiteUrl } from '../background/trade-site';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { MapInfoService } from './map-info.service';
import { MapSearchPrefs, inSearch } from './map-verdict';
import {
  CorruptedState,
  DEFAULT_PRICE_CURRENCY,
  FlagState,
  PriceCurrency,
  TIER_MAX,
  TIER_MIN,
  TradeStatGroup,
  WaystoneRarity,
  WaystoneStatMatch,
  WaystoneTradeOptions,
  buildWaystoneTradeUrl,
  matchWaystoneStats,
  tradeIdsFor,
  tradeProps,
} from './waystone-trade';

export interface WaystoneTradeFilters {
  tierMin: number;
  tierMax: number;
  rarity: WaystoneRarity;
  corrupted: CorruptedState;
  delirious: FlagState;
  sanctified: FlagState;
  priceCurrency: PriceCurrency;
  priceMin: number;
  priceMax: number;
}

const DEFAULT_TRADE_FILTERS: WaystoneTradeFilters = {
  tierMin: 1,
  tierMax: 16,
  rarity: 'any',
  corrupted: 'any',
  delirious: 'any',
  sanctified: 'any',
  priceCurrency: DEFAULT_PRICE_CURRENCY,
  priceMin: 0,
  priceMax: 0,
};

export interface TradeCurrency {
  id: string;
  text: string;
  image?: string;
}

const FALLBACK_CURRENCIES: TradeCurrency[] = [
  { id: 'chaos', text: 'Chaos Orb' },
  { id: 'exalted', text: 'Exalted Orb' },
  { id: 'divine', text: 'Divine Orb' },
];

const FILTERS_KEY = 'gde.waystonetrade.v2';

// Item Quantity has no filter on the site.
type PropOption = 'itemRarity' | 'packSize' | 'dropChance' | 'monsterRarity' | 'effectiveness';
const PROP_FILTER: Record<string, PropOption> = {
  'p-rarity': 'itemRarity',
  'p-pack': 'packSize',
  'p-waystones': 'dropChance',
  'p-monsterRarity': 'monsterRarity',
  'p-effectiveness': 'effectiveness',
};

export interface WaystoneTradeResult {
  url: string;
  league: string;
}

export interface WaystoneTradePlan {
  opts: WaystoneTradeOptions;
  // Mods the site has no filter for.
  skipped: string[];
  // The only property sent when "any" is chosen and there are more of them marked.
  onlyProp: string;
  // With "any", the property the site demands even when a wanted modifier is there.
  mustProp: string;
}

type StaticGroup = { id: string; entries: { id: string; text: string; image?: string }[] };

const POE_CDN = 'https://web.poecdn.com';

@Injectable({ providedIn: 'root' })
export class WaystoneTradeService {
  private cfg = inject(ConfigService);
  private data = inject(DataService);
  private maps = inject(MapInfoService);
  private icons = inject(IconsService);

  readonly filters = signal<WaystoneTradeFilters>(this.loadFilters());
  readonly leagues = signal<{ id: string; text: string }[]>([]);
  readonly currencies = signal<TradeCurrency[]>(FALLBACK_CURRENCIES);
  private readonly suggested = signal('');
  private readonly match = signal<WaystoneStatMatch | null>(null);
  private loading: Promise<string | null> | null = null;

  // The saved league while it still exists (kept offline or for a private league); otherwise the suggested one.
  league(): string {
    const saved = this.cfg.config().price.league;
    const list = this.leagues();
    if (saved && (!list.length || /\(PL\d+\)$/.test(saved) || list.some((l) => l.id === saved))) return saved;
    return this.suggested() || saved || 'Standard';
  }

  setLeague(id: string): void {
    if (id) this.cfg.patch('price', { league: id });
  }

  patchFilters(p: Partial<WaystoneTradeFilters>): void {
    this.filters.update((f) => ({ ...f, ...p }));
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(this.filters()));
    } catch {
      /* just not remembered */
    }
  }

  load(): Promise<string | null> {
    if (this.match() && this.leagues().length) return Promise.resolve(null);
    this.loading ??= this.doLoad().finally(() => (this.loading = null));
    return this.loading;
  }

  private async doLoad(): Promise<string | null> {
    const [l, d] = await Promise.all([bridge.price.leagues(), this.match() ? null : bridge.price.data()]);
    if (l.ok) {
      this.leagues.set(l.data.list);
      this.suggested.set(l.data.suggested);
    }
    if (d) {
      if (!d.ok) return d.error;
      const match = matchWaystoneStats(
        this.data.mapMods().filter(inSearch),
        d.data.stats as TradeStatGroup[],
      );
      this.match.set(match);
      const cur = (d.data.static as StaticGroup[]).find((g) => g.id === 'Currency')?.entries ?? [];
      // "sep" entries (empty text) only separate the groups on the site: left out.
      const list = cur.filter((e) => e.id !== 'sep' && e.text).map((e) => ({ id: e.id, text: e.text, image: e.image ? POE_CDN + e.image : '' }));
      if (list.length) this.currencies.set(list);
      // Never silent: modifiers with no id go to debug.log (and show as a warning on screen).
      if (match.missing.length) bridge.price.logUnmatched(match.missing);
    }
    return l.ok ? null : l.error;
  }

  currencyImage(c: TradeCurrency): string {
    return this.icons.get(c.text) || c.image || '';
  }

  // Reactive: reads only signals.
  options(o: MapSearchPrefs, f: WaystoneTradeFilters): WaystoneTradePlan {
    const match = this.match() ?? { ids: new Map(), missing: [] };
    const mods = this.data.mapMods().filter(inSearch);
    const wanted = mods.filter((m) => this.maps.markOf(m.id) === 'want');
    const props = wanted.filter((m) => m.prop && PROP_FILTER[m.id]);
    const mins = this.cfg.config().mapInfo.mins ?? {};
    const opts: WaystoneTradeOptions = {
      tierMin: f.tierMin,
      tierMax: f.tierMax,
      rarity: f.rarity,
      corrupted: f.corrupted,
      delirious: f.delirious,
      sanctified: f.sanctified,
      price: { currency: f.priceCurrency, min: f.priceMin, max: f.priceMax },
      wantMode: o.all ? 'all' : 'any',
      status: this.cfg.config().price.listing,
    };
    const sent = tradeProps(props.map((m) => ({ id: m.id, stars: this.maps.interest(m.id) })), o.all);
    for (const id of sent) opts[PROP_FILTER[id]] = Math.max(1, mins[id.slice(2)] ?? 0);

    const want = tradeIdsFor(wanted.filter((m) => !m.prop).map((m) => m.id), match, 'want');
    const avoid = tradeIdsFor(mods.filter((m) => this.maps.markOf(m.id) === 'avoid').map((m) => m.id), match, 'avoid');
    opts.want = want.ids;
    opts.avoid = avoid.ids;
    // Before the site data loads every modifier looks unmatched: only report real misses.
    const skipped = this.match() ? [...want.missing, ...avoid.missing] : [];
    return { opts, skipped, onlyProp: sent.length < props.length ? sent[0] : '', mustProp: !o.all && sent.length && wanted.some((m) => !m.prop) ? sent[0] : '' };
  }

  async open(o: MapSearchPrefs): Promise<WaystoneTradeResult | { error: string }> {
    const err = await this.load();
    // With no league known, "Standard" would open the wrong market with no warning.
    if (err && (!this.match() || !(this.suggested() || this.cfg.config().price.league))) return { error: err };
    const { opts } = this.options(o, this.filters());
    const league = this.league();
    const url = tradeSiteUrl(buildWaystoneTradeUrl(league, opts), this.data.namesMode());
    await bridge.files.openExternal(url);
    return { url, league };
  }

  // An old or hand-edited value falls back to the default.
  private loadFilters(): WaystoneTradeFilters {
    let raw: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}');
      raw = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return DEFAULT_TRADE_FILTERS;
    }
    const d = DEFAULT_TRADE_FILTERS;
    const num = (v: unknown, def: number, min: number, max: number): number =>
      typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
    const flag = (v: unknown): FlagState => (v === 'yes' || v === 'no' ? v : 'any');
    const tierMin = Math.round(num(raw['tierMin'], d.tierMin, TIER_MIN, TIER_MAX));
    return {
      tierMin,
      tierMax: Math.max(tierMin, Math.round(num(raw['tierMax'], d.tierMax, TIER_MIN, TIER_MAX))),
      rarity: (['any', 'normal', 'magic', 'rare'] as const).find((r) => r === raw['rarity']) ?? d.rarity,
      corrupted: flag(raw['corrupted']),
      delirious: flag(raw['delirious']),
      sanctified: flag(raw['sanctified']),
      priceCurrency: typeof raw['priceCurrency'] === 'string' && raw['priceCurrency'] ? raw['priceCurrency'] : d.priceCurrency,
      priceMin: num(raw['priceMin'], 0, 0, Number.MAX_SAFE_INTEGER),
      priceMax: num(raw['priceMax'], 0, 0, Number.MAX_SAFE_INTEGER),
    };
  }
}
