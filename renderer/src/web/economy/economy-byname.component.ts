import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import type { LiveCurrency } from '../../../../ipc/types';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { tradeSiteUrl } from '../background/trade-site';
import { I18n, TPipe } from '../i18n/i18n';
import { PriceDataService } from '../price-check/trade/price-data.service';
import { IconComponent } from '../ui/icon.component';
import { ALL_KINDS, EconomyState, Row } from './economy.state';
import { EconomyAmountComponent } from './economy-amount.component';
import { fold, movers, pctText } from './economy-history';
import { EconomyItemComponent } from './economy-item.component';
import { EconomySearchBoxComponent } from './economy-search-box.component';
import { TradeSearch, amountText, baseSearch, exchangeUrl, onExchange, parseAmount, searchUrl, siteBase, typeSearch, uniqueSearch } from './economy-trade';

const MAX_SUGGESTIONS = 8;
const MIN_CHARS = 2;
const LIST_ROWS = 9;

interface Pick {
  name: string;
  base: string;
  row: Row | null;
}

// "Pelo nome": price of a unique, gem or currency without having it, plus a trade search.
@Component({
  selector: 'app-economy-byname',
  imports: [TPipe, IconComponent, EconomyAmountComponent, EconomyItemComponent, EconomySearchBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-byname.component.html',
  styleUrls: ['./eco2.scss', './economy-byname.component.scss'],
})
export class EconomyBynameComponent implements OnInit {
  protected readonly eco = inject(EconomyState);
  private game = inject(DataService);
  private i18n = inject(I18n);
  private siteData = inject(PriceDataService);

  protected readonly text = signal('');
  private readonly chosen = signal<Pick | null>(null);
  // Follows a refresh: the price comes from the current list, not from the moment of the click.
  protected readonly picked = computed<Pick | null>(() => {
    const p = this.chosen();
    if (!p?.row) return p;
    const { kind, id } = p.row;
    return { ...p, row: this.eco.data()[kind]?.find((r) => r.id === id) ?? p.row };
  });
  protected readonly loading = signal(true);
  private readonly bases = signal<string[]>([]);

  protected readonly watchOpen = signal(false);
  protected readonly watchMax = signal('');
  protected readonly watchCur = signal<LiveCurrency>('divine');
  protected readonly watchMsg = signal<{ text: string; bad: boolean } | null>(null);
  protected readonly watchBusy = signal(false);
  protected readonly currencies: readonly LiveCurrency[] = ['exalted', 'divine', 'chaos'];

  protected readonly typing = computed(() => fold(this.text()).length >= MIN_CHARS);
  // Something to look at before typing.
  protected readonly lists = computed<{ label: string; rows: Row[] }[]>(() => {
    const all = Object.values(this.eco.data()).flat();
    if (!all.length) return [];
    const m = movers(all, LIST_ROWS);
    return [
      { label: 'eco2.byname.up', rows: m.up },
      { label: 'eco2.byname.down', rows: m.down },
      { label: 'eco2.byname.top', rows: m.top },
    ];
  });

  protected readonly suggestions = computed<Pick[]>(() => {
    const q = fold(this.text());
    if (q.length < MIN_CHARS) return [];
    const hit = (s: string) => fold(s).includes(q) || fold(this.game.gameName(s)).includes(q);
    const out: Pick[] = [];
    for (const rows of Object.values(this.eco.data())) for (const r of rows) if (hit(r.name)) out.push({ name: r.name, base: r.base ?? '', row: r });
    for (const b of this.bases()) if (hit(b)) out.push({ name: b, base: b, row: null });
    // Names that start with the text first, then the dearest.
    const starts = (p: Pick) => (fold(p.name).startsWith(q) || fold(this.game.gameName(p.name)).startsWith(q) ? 0 : 1);
    return out.sort((a, b) => starts(a) - starts(b) || (b.row?.div ?? 0) - (a.row?.div ?? 0)).slice(0, MAX_SUGGESTIONS);
  });

  constructor() {
    // Runs when the tab opens and again on a league change, which empties the prices.
    effect(() => {
      if (!this.eco.league()) return;
      untracked(() => {
        // The price of the other league would stay on the card.
        this.chosen.set(null);
        void this.loadKinds();
      });
    });
  }

  async ngOnInit(): Promise<void> {
    // Tells which items the exchange page knows; without it only the lineage gems go to the item search.
    void this.siteData.load().catch(() => undefined);
    const r = await fetch('data/item-catalog.json').catch(() => null);
    if (!r?.ok) return;
    const j = (await r.json().catch(() => ({}))) as { uniques?: Record<string, { base: string }> };
    this.bases.set([...new Set(Object.values(j.uniques ?? {}).map((u) => u.base))].filter(Boolean).sort());
  }

  private async loadKinds(): Promise<void> {
    this.loading.set(true);
    try {
      await this.eco.loadKinds(ALL_KINDS);
    } finally {
      this.loading.set(false);
    }
  }

  protected choose(p: Pick): void {
    this.chosen.set(p);
    this.text.set('');
    this.watchOpen.set(false);
    this.watchMsg.set(null);
  }

  protected chooseRow(r: Row): void {
    this.choose({ name: r.name, base: r.base ?? '', row: r });
  }

  protected changeText(r: Row): string {
    return pctText(r.change === null ? null : r.change / 100, this.i18n.locale());
  }

  protected kindText(p: Pick): string {
    if (!p.row) return this.i18n.t('eco2.byname.base');
    return (p.row.base ? this.game.gameName(p.row.base) + ' · ' : '') + this.eco.kindLabel(p.row.kind);
  }

  protected curIcon(c: LiveCurrency): string {
    return this.eco.orbIcon(c === 'exalted' ? 'Exalted Orb' : c === 'divine' ? 'Divine Orb' : 'Chaos Orb');
  }

  protected isUnique(p: Pick): boolean {
    return !!p.row?.base;
  }

  private uniqueQuery(p: Pick): TradeSearch {
    return uniqueSearch(p.name, siteBase(p.name, p.base, this.siteData.loaded() ? this.siteData.uniquesOf(p.base) : null));
  }

  // Exchange items open on the exchange page; uniques and bases on the item search.
  // The item search carries English names, which the Portuguese site refuses, so only the exchange page follows the game language.
  protected openTrade(p: Pick): void {
    const league = this.eco.league();
    if (!this.isUnique(p) && p.row) {
      const { id, kind } = p.row;
      const url = onExchange(id, kind, this.siteData.exchangeIds()) ? tradeSiteUrl(exchangeUrl(league, id), this.game.namesMode()) : searchUrl(league, typeSearch(p.name));
      return void bridge.files.openExternal(url);
    }
    const url = this.isUnique(p) ? searchUrl(league, this.uniqueQuery(p)) : searchUrl(league, baseSearch(p.base));
    void bridge.files.openExternal(url);
  }

  protected openWatch(p: Pick): void {
    const div = p.row?.div ?? 0;
    const ex = p.row?.ex ?? 0;
    const inDiv = div >= 1;
    this.watchCur.set(inDiv ? 'divine' : 'exalted');
    this.watchMax.set(p.row ? amountText(Math.round((inDiv ? div : ex) * 100) / 100, this.i18n.locale()) : '');
    this.watchMsg.set(null);
    this.watchOpen.set(true);
  }

  protected async startWatch(p: Pick): Promise<void> {
    if (this.watchBusy()) return;
    const amount = parseAmount(this.watchMax(), this.i18n.locale());
    if (!(amount > 0)) return this.watchMsg.set({ text: this.i18n.t('live.badPrice'), bad: true });
    const q: TradeSearch = this.isUnique(p) ? this.uniqueQuery(p) : baseSearch(p.base);
    const filters = q.query['filters'] as Record<string, { filters: Record<string, unknown> }>;
    filters['trade_filters'] = { filters: { price: { option: this.watchCur(), max: amount } } };
    this.watchBusy.set(true);
    this.watchMsg.set(null);
    try {
      const r = await bridge.live.addQuery(this.eco.league(), q, p.name, { amount, currency: this.watchCur() });
      this.watchMsg.set(r.ok ? { text: this.i18n.t('live.started'), bad: false } : { text: r.error, bad: true });
    } finally {
      this.watchBusy.set(false);
    }
  }
}
