import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { EconomyState, UNIQUE_KINDS } from './economy.state';
import { EconomyAmountComponent } from './economy-amount.component';
import { fold } from './economy-history';
import { EconomyItemComponent } from './economy-item.component';
import { EconomySearchBoxComponent } from './economy-search-box.component';
import { GambleRow, ListingPrice, baseSearch, currencyPicture, fillBases, firstPricedListing, gambleRows, searchUrl, uniquePrice } from './economy-trade';

const TOP = 60;
const FETCH_LISTINGS = 10;

interface BaseCost {
  busy: boolean;
  price?: ListingPrice;
  error?: string;
}

// "Gamble": white bases worth an Orb of Chance, by the price of the unique they can turn into.
@Component({
  selector: 'app-economy-gamble',
  imports: [TPipe, IconComponent, EconomyAmountComponent, EconomyItemComponent, EconomySearchBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-gamble.component.html',
  styleUrl: './eco2.scss',
})
export class EconomyGambleComponent implements OnInit {
  protected readonly eco = inject(EconomyState);
  private game = inject(DataService);
  private i18n = inject(I18n);

  private readonly catalog = signal<{ name: string; base: string }[]>([]);
  protected readonly loading = signal(true);
  private readonly catalogFailed = signal(false);
  // Derived, so a Refresh that brings the prices also clears it.
  protected readonly failed = computed(() => this.catalogFailed() || !UNIQUE_KINDS.some((k) => this.eco.data()[k]?.length));
  protected readonly costs = signal<Record<string, BaseCost>>({});
  protected readonly text = signal('');

  protected readonly rows = computed<GambleRow[]>(() => {
    const data = this.eco.data();
    const byName = new Map<string, { div: number; icon: string; base: string }[]>();
    const uniques = UNIQUE_KINDS.flatMap((k) => data[k] ?? []);
    for (const r of uniques) byName.set(fold(r.name), [...(byName.get(fold(r.name)) ?? []), { div: r.div, icon: r.icon, base: r.base ?? '' }]);
    const price = (name: string, base: string) => uniquePrice(byName.get(fold(name)) ?? [], base);
    const q = fold(this.text());
    const all = gambleRows(fillBases(this.catalog(), uniques), price);
    const hit = (s: string) => fold(s).includes(q) || fold(this.game.gameName(s)).includes(q);
    return (q ? all.filter((r) => hit(r.base) || r.uniques.some((u) => hit(u.name))) : all).slice(0, TOP);
  });

  protected readonly divIcon = computed(() => currencyPicture('divine', (n) => this.eco.orbIcon(n)).icon);

  constructor() {
    // Runs when the tab opens and again on a league change, which empties the prices.
    effect(() => {
      if (!this.eco.league()) return;
      untracked(() => {
        this.costs.set({});
        void this.loadUniques();
      });
    });
  }

  async ngOnInit(): Promise<void> {
    try {
      const r = await fetch('data/item-catalog.json');
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as { uniques?: Record<string, { name: string; base: string }> };
      this.catalog.set(Object.values(j.uniques ?? {}));
    } catch {
      this.catalogFailed.set(true);
    }
  }

  private async loadUniques(): Promise<void> {
    this.loading.set(true);
    try {
      await this.eco.loadKinds(UNIQUE_KINDS);
    } finally {
      this.loading.set(false);
    }
  }

  // English base names: the Portuguese site refuses them, so the search opens on the English site.
  protected openBase(base: string): void {
    void bridge.files.openExternal(searchUrl(this.eco.league(), baseSearch(base)));
  }

  // One search per click, like the price check.
  protected async cost(base: string): Promise<void> {
    if (this.costs()[base]?.busy) return;
    const league = this.eco.league();
    // An answer for the league left behind is dropped.
    const set = (c: BaseCost): void => {
      if (league === this.eco.league()) this.setCost(base, c);
    };
    set({ busy: true });
    try {
      const s = await bridge.price.search(league, baseSearch(base));
      if (!s.ok) throw new Error(s.error);
      const ids = s.data.result.slice(0, FETCH_LISTINGS);
      if (!ids.length) return set({ busy: false, error: this.i18n.t('eco2.gamble.noListing') });
      const f = await bridge.price.fetch(ids, s.data.id);
      if (!f.ok) throw new Error(f.error);
      const price = firstPricedListing(f.data);
      set(price ? { busy: false, price } : { busy: false, error: this.i18n.t('eco2.gamble.noListing') });
    } catch (e) {
      set({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  protected curIcon(id: string): string {
    return currencyPicture(id, (n) => this.eco.orbIcon(n)).icon || (this.eco.currencyRows().find((r) => r.id === id)?.icon ?? '');
  }

  protected curName(id: string): string {
    const name = currencyPicture(id, () => '').name || this.eco.currencyRows().find((r) => r.id === id)?.name;
    return name ? this.game.gameName(name) : id;
  }

  protected baseName(base: string): string {
    return this.game.gameName(base);
  }

  private setCost(base: string, c: BaseCost): void {
    this.costs.update((m) => ({ ...m, [base]: c }));
  }
}
