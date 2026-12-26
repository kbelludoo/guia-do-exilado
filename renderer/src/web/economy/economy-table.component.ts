import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { filterRows, gapPath } from './economy-history';
import { EconomyState, Row, SortKey } from './economy.state';

@Component({
  selector: 'app-economy-table',
  host: { style: 'display: contents' },
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-table.component.html',
  styleUrls: ['./shared.scss', './economy-table.component.scss'],
})
export class EconomyTableComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(EconomyState);

  protected readonly rows = computed(() => {
    const q = this.state.filter().trim();
    const all = this.state.data();
    let list: Row[];
    if (q) {
      list = Object.values(all).flat();
    } else if (this.state.view() === 'fav') {
      list = this.state.favRows();
    } else {
      list = all[this.state.view()] ?? [];
    }
    list = filterRows(list, q, (n) => this.state.nm(n));
    const key = this.state.sortKey();
    const dir = this.state.sortDesc() ? -1 : 1;
    return [...list].sort((a, b) => {
      if (key === 'name') return this.state.nm(a.name).localeCompare(this.state.nm(b.name), this.i18n.locale()) * dir;
      const x = (key === 'div' ? a.div : key === 'ex' ? (a.ex ?? 0) : (a.change ?? -Infinity)) as number;
      const y = (key === 'div' ? b.div : key === 'ex' ? (b.ex ?? 0) : (b.change ?? -Infinity)) as number;
      return (x - y) * dir;
    });
  });

  protected readonly searching = this.state.searching;

  protected sort(k: SortKey): void {
    if (this.state.sortKey() === k) this.state.sortDesc.set(!this.state.sortDesc());
    else {
      this.state.sortKey.set(k);
      this.state.sortDesc.set(k !== 'name');
    }
  }

  protected pick(r: Row): void {
    if (r.noPrice) return;
    this.state.selected.set({ kind: r.kind, id: r.id });
  }

  protected spark(r: Row): string {
    const known = r.series.filter((v): v is number => v !== null);
    if (known.length < 2) return '';
    const lo = Math.min(...known);
    const span = Math.max(...known) - lo || 1;
    return gapPath(r.series, (i) => (i / (r.series.length - 1)) * 70, (v) => 20 - ((v - lo) / span) * 18 - 1);
  }
}
