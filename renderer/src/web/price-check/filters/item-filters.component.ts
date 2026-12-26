import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { IconsService } from '../../background/icons.service';
import { TPipe } from '../../i18n/i18n';
import { GamePipe } from '../game-text.service';
import { ItemTitleComponent } from '../header/item-title.component';
import { PriceCheckState } from '../price-check.state';
import { PriceService } from '../trade/price.service';
import { impliedRarity } from '../trade/pathofexile-trade';
import type { ItemFilterState, NumFilter, PricePlan, RarityOption } from './interfaces';
import { numChipsOf, type NumChip, type NumKey } from './num-chips';
import { NumFieldComponent } from './num-field.component';

// Each click moves to the next one; the item's own rarity comes selected.
const RARITY_CYCLE: RarityOption[] = ['normal', 'magic', 'rare', 'nonunique', 'any'];

@Component({
  selector: 'app-item-filters',
  imports: [TPipe, GamePipe, ItemTitleComponent, NumFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-filters.component.html',
  styleUrl: './item-filters.component.scss',
})
export class ItemFiltersComponent {
  protected state = inject(PriceCheckState);
  private svc = inject(PriceService);
  private icons = inject(IconsService);

  // Shows exactly what the search sends.
  protected rarityShown(p: PricePlan): RarityOption {
    return p.filters.rarity.enabled ? p.filters.rarity.value : impliedRarity(p);
  }

  protected cycleRarity(current: RarityOption): void {
    const next = RARITY_CYCLE[(RARITY_CYCLE.indexOf(current) + 1) % RARITY_CYCLE.length];
    this.state.setFilter('rarity', { enabled: true, value: next });
    this.state.rarityPicked.set(true);
  }

  protected readonly enabledCount = computed(() => (this.state.plan()?.stats ?? []).filter((s) => s.enabled).length);

  protected readonly numChips = computed<NumChip[]>(() => {
    const p = this.state.plan();
    const start = this.state.startFilters();
    return p && start ? numChipsOf(p, start) : [];
  });

  protected readonly showFlags = computed(() => {
    const p = this.state.plan();
    return !!p && p.mode === 'search' && !p.unique && !p.gem && !p.isWaystone;
  });

  protected readonly hasFlags = computed(() => {
    const p = this.state.plan();
    return !!p && (!!p.foilItem || !p.isWaystone || this.showFlags());
  });

  protected icon(name: string): string {
    return this.icons.get(name);
  }

  protected cycleCorrupted(): void {
    const order: ItemFilterState['corrupted'][] = ['any', 'yes', 'no'];
    const cur = this.state.plan()?.filters.corrupted ?? 'any';
    this.state.setFilter('corrupted', order[(order.indexOf(cur) + 1) % 3]);
  }

  protected cycleFlag(key: 'mirrored' | 'sanctified' | 'foil'): void {
    const order: ('any' | 'yes' | 'no')[] = key === 'foil' ? ['any', 'yes'] : ['any', 'yes', 'no'];
    const cur = this.state.plan()?.filters[key] ?? 'any';
    this.state.setFilter(key, order[(order.indexOf(cur) + 1) % order.length]);
  }

  // Touching the value turns the filter on.
  protected setNum(key: NumKey, patch: Partial<NumFilter>): void {
    this.state.setFilter(key, { ...patch, enabled: true } as Partial<ItemFilterState[NumKey]>);
  }

  protected toggleNum(key: NumKey): void {
    const cur = this.state.plan()?.filters[key];
    if (cur) this.state.setFilter(key, { enabled: !cur.enabled } as Partial<ItemFilterState[NumKey]>);
  }

  protected async togglePreset(): Promise<void> {
    const p = this.state.plan();
    if (!p || !this.state.item() || this.svc.busy()) return;
    this.state.rebuild(p.preset === 'base' ? 'pseudo' : 'base');
    await this.state.search();
  }

  protected pickUnique(name: string): void {
    const p = this.state.plan();
    if (!p) return;
    this.state.plan.set({ ...p, unique: { name, type: p.baseType ?? '' }, title: name, subtitle: p.baseType ?? '', candidates: [], reason: undefined, canToggleBase: false, fixedLabel: p.baseType ?? '', filters: { ...p.filters, byBase: false, mirrored: 'any', sanctified: 'any', unidentified: false } });
    void this.state.search();
  }
}
