import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { I18n } from '../i18n/i18n';
import { PriceDataService } from '../price-check/trade/price-data.service';
import { ninjaImage } from '../ui/ninja-image';
import { DIVINE_ID, EcoItem, EcoSummary, LeagueStartData, dataTimeText, inShownCurrency, isStale, pctText, priceIn } from './economy-history';
import { currencyPicture } from './economy-trade';
import { EconomyState, RefreshResult } from './economy.state';

// The main process keeps its copy for the same time.
const KEEP_MS = 10 * 60 * 1000;

// History and league start data: downloaded only when one of those tabs opens or the player clicks Refresh.
@Injectable({ providedIn: 'root' })
export class EconomyHistoryState {
  private eco = inject(EconomyState);
  private game = inject(DataService);
  private icons = inject(IconsService);
  private i18n = inject(I18n);
  private siteData = inject(PriceDataService);

  readonly summary = signal<EcoSummary | null>(null);
  readonly loaded = signal(false);
  readonly busy = signal(false);
  readonly failed = signal(false);
  readonly refreshed = signal<RefreshResult>('');
  // When the numbers were published (0 = unknown).
  readonly publishedAt = computed(() => Date.parse(this.summary()?.updated ?? '') || 0);
  private loadedAt = 0;
  private loadedFor = '';
  private inFlightFor = '';
  private again = false;

  // Pictures poe.ninja does not have: lineage gems from the app, the rest from the trade site's lists already in memory.
  private readonly gemIcons = signal<Record<string, string>>({});
  private picturesAsked = false;

  readonly leagueStart = signal<LeagueStartData | null>(null);
  readonly leagueStartFailed = signal(false);

  // Category and search of Rates; like in Prices, a search looks in every category.
  readonly rateCat = signal('');
  readonly rateText = signal('');
  readonly searchingRates = computed(() => this.rateText().trim().length > 0);

  private readonly divine = computed(() => this.summary()?.items.find((i) => i.id === DIVINE_ID));
  // One Divine rate for the whole tab: the Divine row's own price (older files wrote a different hour in `div`).
  readonly divEx = computed(() => this.divine()?.p || this.summary()?.div || null);
  // Series and changes in the currency each price is shown in; `p` stays in Exalted.
  readonly items = computed(() => (this.summary()?.items ?? []).map((i) => inShownCurrency(i, this.divine())));
  readonly byId = computed(() => new Map(this.items().map((i) => [i.id, i])));

  private loadPictures(): void {
    if (this.picturesAsked) return;
    this.picturesAsked = true;
    void this.siteData.load().catch(() => undefined);
    void fetch('data/gem-icons.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { names?: Record<string, string> } | null) => this.gemIcons.set(j?.names ?? {}))
      .catch(() => undefined);
  }

  async load(force = false): Promise<void> {
    this.loadPictures();
    const league = this.eco.league();
    // A league change during a download loads the new league as soon as the old one finishes.
    if (this.busy()) {
      if (league !== this.inFlightFor) this.again = true;
      return;
    }
    if (!force && this.loaded() && this.loadedFor === league && Date.now() - this.loadedAt < KEEP_MS) return;
    const before = this.publishedAt();
    this.refreshed.set('');
    this.busy.set(true);
    this.inFlightFor = league;
    this.again = false;
    this.failed.set(false);
    try {
      await this.icons.load();
      const r = await bridge.price.history(league, force);
      // A reply for a league no longer chosen is dropped.
      if (league === this.eco.league()) {
        if (!r.ok) throw new Error(r.error);
        this.summary.set((r.data as EcoSummary | null) ?? null);
        this.loadedFor = league;
        this.loaded.set(true);
        this.loadedAt = Date.now();
        if (force) this.refreshed.set(this.publishedAt() === before ? 'same' : 'new');
      }
    } catch {
      // The old numbers stay on screen; the tab says the download failed.
      this.failed.set(true);
      if (force) this.refreshed.set('fail');
    } finally {
      this.busy.set(false);
      this.inFlightFor = '';
    }
    if (this.again) {
      this.again = false;
      await this.load();
    }
  }

  clearResult(): void {
    this.refreshed.set('');
    if (this.loaded()) this.failed.set(false);
  }

  forget(): void {
    this.rateCat.set('');
    this.loadedFor = '';
    this.summary.set(null);
    this.loaded.set(false);
    this.refreshed.set('');
  }

  async loadLeagueStart(): Promise<void> {
    this.loadPictures();
    if (this.leagueStart()) return;
    try {
      await this.icons.load();
      const r = await fetch('data/economy-league-start.json');
      if (!r.ok) throw new Error(String(r.status));
      this.leagueStart.set((await r.json()) as LeagueStartData);
      this.leagueStartFailed.set(false);
    } catch {
      this.leagueStartFailed.set(true);
    }
  }

  icon(name: string, img = ''): string {
    const known = this.icons.get(name) || ninjaImage(img) || this.gemIcons()[name.toLowerCase()];
    if (known || !this.siteData.loaded()) return known ?? '';
    return this.siteData.currency(name)?.image ?? '';
  }

  itemIcon(id: string): string {
    const it = this.byId().get(id);
    const pic = currencyPicture(id, (n) => this.icons.get(n));
    return (it ? this.icon(it.n, it.img) : '') || pic.icon;
  }

  name(id: string): string {
    const it = this.byId().get(id);
    if (it) return this.game.gameName(it.n);
    const known = currencyPicture(id, () => '').name;
    return known ? this.game.gameName(known) : id.split('/').pop() || id;
  }

  // Exalted or Divine, with the picture of that currency.
  price(pEx: number, id = ''): { text: string; icon: string; alt: string } {
    const p = priceIn(pEx, this.divEx(), id);
    const name = p.unit === 'div' ? 'Divine Orb' : 'Exalted Orb';
    return { text: this.eco.fmt(p.value), icon: this.icons.get(name), alt: this.game.gameName(name) };
  }

  // A value taken from the item's own series.
  past(v: number, it: EcoItem): { text: string; icon: string; alt: string } {
    return { ...this.price(it.p, it.id), text: this.eco.fmt(v) };
  }

  pct(v: number | null): string {
    return pctText(v, this.i18n.locale());
  }

  num(v: number): string {
    return Math.round(v).toLocaleString(this.i18n.locale());
  }

  updatedText(): string {
    return dataTimeText(this.summary()?.hour ?? 0, new Date(), this.i18n.locale());
  }

  stale(): boolean {
    return isStale(this.summary()?.hour ?? 0, new Date());
  }

  sparkPoints(it: EcoItem, count: number, w = 110, h = 34): string {
    const pts = it.s.slice(-count).map((v, i) => [i, v] as const).filter((x): x is readonly [number, number] => x[1] !== null);
    if (pts.length < 2) return '';
    const lo = Math.min(...pts.map((p) => p[1]));
    const hi = Math.max(...pts.map((p) => p[1]));
    const span = hi - lo || 1;
    return pts.map(([i, v]) => `${((i / (count - 1)) * w).toFixed(1)},${(3 + (1 - (v - lo) / span) * (h - 6)).toFixed(1)}`).join(' ');
  }
}
