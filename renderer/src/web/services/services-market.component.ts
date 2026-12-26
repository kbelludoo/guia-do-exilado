import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { ServiceItem } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { type SelectOption } from '../ui/select.component';
import { ServicesBrowseComponent } from './services-browse.component';
import { SvcHoursComponent, SvcPicComponent, SvcPriceComponent, SvcWhoComponent } from './services-bits.component';
import { ServicesState } from './services.state';
import { filterItems, fmtAmount, hoursText, priceCompare, repCompare, toViewer } from './services-view';

// Mercado tab: items in bulk, priced per unit; the detail picks how many to whisper for.
@Component({
  selector: 'app-services-market',
  imports: [BusyDirective, TPipe, IconComponent, ServicesBrowseComponent, SvcHoursComponent, SvcPicComponent, SvcPriceComponent, SvcWhoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './services-market.component.html',
  styleUrls: ['./services-shared.scss', './services-market.component.scss'],
})
export class ServicesMarketComponent {
  protected readonly state = inject(ServicesState);
  private i18n = inject(I18n);

  protected readonly type = signal('');
  protected readonly query = signal('');
  protected readonly sort = signal('price');
  protected readonly nowOnly = signal(false);
  protected readonly open = signal(0);
  // Quantity typed in the open detail.
  protected readonly qty = signal(0);

  protected readonly all = computed(() => this.state.lists().sell ?? []);
  protected readonly sortOptions = computed<SelectOption[]>(() => [
    { value: 'price', label: this.i18n.t('svc.sort.price') },
    { value: 'qty', label: this.i18n.t('svc.sort.qty') },
    { value: 'rep', label: this.i18n.t('svc.sort.rep') },
  ]);
  protected readonly shown = computed(() => {
    const list = filterItems(this.all(), { type: this.type(), query: this.query(), nowOnly: this.nowOnly() }, this.state.now());
    const by = this.sort();
    let cmp: (a: ServiceItem, b: ServiceItem) => number = repCompare;
    if (by === 'qty') cmp = (a, b) => (b.qty ?? 0) - (a.qty ?? 0);
    if (by === 'price') cmp = priceCompare(this.state.rates(), list);
    return list.sort(cmp);
  });
  protected readonly current = computed(() => this.all().find((s) => s.id === this.open()) ?? null);
  protected readonly qtyProblem = computed(() => {
    const s = this.current();
    const n = this.qty();
    if (!s) return '';
    if (!Number.isInteger(n) || n < (s.minQty ?? 1)) return 'svc.deal.below';
    if (n > (s.qty ?? 0)) return 'svc.deal.above';
    return '';
  });

  protected num(n: number): string {
    return fmtAmount(n, this.i18n.lang());
  }

  protected toggle(s: ServiceItem): void {
    if (this.open() === s.id) return this.open.set(0);
    this.open.set(s.id);
    this.qty.set(s.minQty ?? 1);
  }

  protected setQty(v: string): void {
    this.qty.set(v.trim() === '' ? 0 : Number(v));
  }

  protected mine(s: ServiceItem): boolean {
    return this.state.myIds().has(s.id);
  }

  protected hours(s: ServiceItem): string {
    return s.schedule ? hoursText(this.i18n, toViewer(s.schedule, this.state.now())) : this.i18n.t('svc.hours.none');
  }

  protected whisper(e: Event, s: ServiceItem, qty: number, mode: 'whisper' | 'copy' = 'whisper'): void {
    e.stopPropagation();
    void this.state.request(s, mode, qty);
  }
}
