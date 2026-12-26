import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { bridge, type LiveCurrency } from '../../background/bridge';
import { ConfigService } from '../../background/config.service';
import { I18n, TPipe } from '../../i18n/i18n';
import { IconComponent } from '../../ui/icon.component';
import { applyRange } from '../filters/adjust-filters';
import { NumFieldComponent } from '../filters/num-field.component';
import { applyQuality, qualityCounts } from '../filters/pseudo/item-property';
import { PriceCheckState } from '../price-check.state';
import { buildSearchQuery } from '../trade/pathofexile-trade';
import { startTyping, stopTyping } from '../text-focus';
import { PriceService } from '../trade/price.service';

const LIVE_CURRENCIES: LiveCurrency[] = ['exalted', 'divine', 'chaos'];

@Component({
  selector: 'app-action-bar',
  imports: [TPipe, IconComponent, NumFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './action-bar.component.html',
  styleUrl: './action-bar.component.scss',
})
export class ActionBarComponent {
  protected state = inject(PriceCheckState);
  protected svc = inject(PriceService);
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);

  // Live search: the current search, up to the maximum price the player types.
  protected readonly currencies = LIVE_CURRENCIES;
  protected readonly watchOpen = signal(false);
  protected readonly watchMax = signal('');
  protected readonly watchCur = signal<LiveCurrency>('divine');
  protected readonly watchBusy = signal(false);
  protected readonly watchMsg = signal<{ text: string; bad: boolean } | null>(null);

  // Only defence and physical DPS change with quality.
  protected readonly canQuality = computed(() => {
    const item = this.state.item();
    return !!item && qualityCounts(this.state.plan()?.stats ?? [], item);
  });

  protected setSimQuality(v: number | null): void {
    const p = this.state.plan();
    const it = this.state.item();
    if (!p || !it) return;
    this.state.plan.set(applyQuality(p, it, v === null ? null : Math.min(30, Math.max(0, v)), this.state.rangePct()));
    this.state.dirty.set(true);
  }

  constructor() {
    // A new item closes the panel; editing the filters keeps it.
    effect(() => {
      this.state.item();
      untracked(() => {
        this.watchOpen.set(false);
        this.watchMsg.set(null);
      });
    });
  }

  protected setExact(exact: boolean): void {
    if (exact === this.state.isExact()) return;
    this.cfg.patch('price', { exact });
    const p = this.state.plan();
    if (!p) return;
    const it = this.state.item();
    const q = p.simQuality;
    let next = applyRange(p, this.state.rangePct());
    if (it && q !== null) next = applyQuality(next, it, q, this.state.rangePct());
    this.state.plan.set(next);
    void this.state.search();
  }

  protected readonly editText = startTyping;
  protected readonly doneText = stopTyping;

  // Opens with the cheapest listing on screen as the starting price.
  protected toggleWatch(): void {
    if (this.watchOpen()) return this.watchOpen.set(false);
    const first = this.svc.listings().find((r) => !r.gone && LIVE_CURRENCIES.includes(r.currency as LiveCurrency));
    if (first) {
      this.watchMax.set(String(first.amount));
      this.watchCur.set(first.currency as LiveCurrency);
    }
    this.watchMsg.set(null);
    this.watchOpen.set(true);
  }

  protected async startWatch(): Promise<void> {
    const plan = this.state.plan();
    const amount = Number(this.watchMax().replace(',', '.'));
    if (!plan || this.watchBusy()) return;
    if (!(amount > 0)) return this.watchMsg.set({ text: this.i18n.t('live.badPrice'), bad: true });
    const currency = this.watchCur();
    const q = buildSearchQuery(plan, this.state.listing(), undefined, this.svc.simplified()) as { query: { filters?: Record<string, { filters: Record<string, unknown> }> } };
    const filters = (q.query.filters ??= {});
    (filters['trade_filters'] ??= { filters: {} }).filters['price'] = { option: currency, max: amount };
    const name = plan.unique?.name || plan.gem || plan.baseType || plan.categoryLabel || '';
    this.watchBusy.set(true);
    try {
      const r = await bridge.live.addQuery(this.svc.league(), q, name, { amount, currency });
      this.watchMsg.set(r.ok ? { text: this.i18n.t('live.started'), bad: false } : { text: r.error, bad: true });
    } finally {
      this.watchBusy.set(false);
    }
  }
}
