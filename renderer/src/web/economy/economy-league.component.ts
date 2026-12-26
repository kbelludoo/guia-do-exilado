import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { EconomyAmountComponent } from './economy-amount.component';
import { LeagueStartOpts, filterItems, priceIn, rankLeagueStart } from './economy-history';
import { EconomyHistoryState } from './economy-history.state';
import { EconomyItemComponent } from './economy-item.component';
import { EconomySearchBoxComponent } from './economy-search-box.component';
import { EconomyState } from './economy.state';

const TOP = 50;

// "Começo de liga": what rose (or fell) the most in the first week of the last leagues; a static file shipped with the app.
@Component({
  selector: 'app-economy-league',
  imports: [TPipe, EconomyAmountComponent, EconomyItemComponent, EconomySearchBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-league.component.html',
  styleUrl: './eco2.scss',
})
export class EconomyLeagueComponent implements OnInit {
  protected readonly h = inject(EconomyHistoryState);
  protected readonly eco = inject(EconomyState);

  protected readonly opts = signal<LeagueStartOpts>({ mode: 'avg', dir: 'buy', minVol: 'mid' });
  protected readonly text = signal('');
  protected readonly vols = ['low', 'mid', 'high'] as const;

  protected readonly data = this.h.leagueStart;
  protected readonly rows = computed(() => {
    const d = this.data();
    if (!d) return [];
    // Ranked before the search, so an item keeps its place in the full list.
    const ranked = rankLeagueStart(d, this.opts()).map((r, i) => ({ ...r, rank: i + 1, n: r.item.name, c: r.item.cat }));
    return filterItems(ranked, { cat: '', text: this.text() }, (n) => this.eco.nm(n)).slice(0, TOP);
  });
  protected readonly leagueNames = computed(() => (this.data()?.leagues ?? []).map((l) => l.name).join(' · '));
  protected readonly total = computed(() => this.data()?.leagues.length ?? 0);

  // Exalted below one Divine, Divine above, at that day's rate.
  protected price(ex: number, div: number | null): { text: string; icon: string; alt: string } {
    const p = priceIn(ex, div);
    const name = p.unit === 'div' ? 'Divine Orb' : 'Exalted Orb';
    return { text: this.eco.fmt(p.value), icon: this.h.icon(name), alt: this.eco.nm(name) };
  }

  ngOnInit(): void {
    void this.h.loadLeagueStart();
  }

  protected set<K extends keyof LeagueStartOpts>(k: K, v: LeagueStartOpts[K]): void {
    this.opts.update((o) => ({ ...o, [k]: v }));
  }
}
