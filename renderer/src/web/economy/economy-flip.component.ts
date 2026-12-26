import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { EconomyAmountComponent } from './economy-amount.component';
import { EconomyBarsComponent } from './economy-bars.component';
import { EconomyFlipItemComponent } from './economy-flip-item.component';
import { EconomyFlipLoopComponent } from './economy-flip-loop.component';
import { EcoLoop, EcoPair, filterItems, filterLoops, filterPairs, loopItem } from './economy-history';
import { EconomyHistoryState } from './economy-history.state';
import { EconomyItemComponent } from './economy-item.component';
import { EconomyRouteComponent } from './economy-route.component';
import { EconomySearchBoxComponent } from './economy-search-box.component';
import { EconomyState } from './economy.state';

const MIN_VOLUMES = [0, 10, 50, 200] as const;
const MAX_ROWS = 40;
const MIN_TREND_CONF = 2;

type FlipView = 'margin' | 'loops' | 'trend';

// "Flip": where there was a margin in the last hour, loops back to the same currency and what is rising.
@Component({
  selector: 'app-economy-flip',
  imports: [TPipe, EconomyAmountComponent, EconomyBarsComponent, EconomyFlipItemComponent, EconomyFlipLoopComponent, EconomyItemComponent, EconomyRouteComponent, EconomySearchBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-flip.component.html',
  styleUrl: './eco2.scss',
})
export class EconomyFlipComponent {
  protected readonly h = inject(EconomyHistoryState);
  protected readonly eco = inject(EconomyState);

  protected readonly views: readonly { id: FlipView; label: string }[] = [
    { id: 'margin', label: 'eco2.flip.margin' },
    { id: 'loops', label: 'eco2.flip.loops' },
    { id: 'trend', label: 'eco2.flip.trend' },
  ];
  protected readonly view = signal<FlipView>('margin');
  protected readonly volumes = MIN_VOLUMES;
  protected readonly minVol = signal<number>(50);
  protected readonly text = signal('');

  private readonly pickedPair = signal('');
  private readonly pickedLoop = signal('');
  private readonly pickedItem = signal('');

  protected readonly pairs = computed(() => filterPairs(this.h.summary()?.pairs ?? [], { text: this.text(), minVol: this.minVol() }, this.names).slice(0, MAX_ROWS));
  protected readonly loops = computed(() => filterLoops(this.h.summary()?.loops ?? [], this.text(), this.names).slice(0, MAX_ROWS));
  protected readonly trend = computed(() =>
    filterItems(this.h.items(), { cat: '', text: this.text() }, (n) => this.eco.nm(n))
      .filter((i) => i.vh >= this.minVol() && i.conf >= MIN_TREND_CONF)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_ROWS),
  );

  // The first row is open until one is clicked, and again when the clicked one leaves the list.
  protected readonly pair = computed(() => this.pairs().find((p) => this.pairKey(p) === this.pickedPair()) ?? this.pairs()[0] ?? null);
  protected readonly loop = computed(() => this.loops().find((l) => this.loopKey(l) === this.pickedLoop()) ?? this.loops()[0] ?? null);
  protected readonly item = computed(() => this.trend().find((i) => i.id === this.pickedItem()) ?? this.trend()[0] ?? null);
  protected readonly itemPair = computed(() => (this.h.summary()?.pairs ?? []).find((p) => p.item === this.item()?.id && p.vh >= this.minVol()) ?? null);

  protected readonly loopItem = loopItem;

  private readonly names = (id: string): string[] => [this.h.byId().get(id)?.n ?? '', this.h.name(id)];

  protected pairKey(p: EcoPair): string {
    return `${p.item}|${p.cur}`;
  }

  protected loopKey(l: EcoLoop): string {
    return l.steps.join('|');
  }

  protected pickPair(p: EcoPair): void {
    this.pickedPair.set(this.pairKey(p));
  }

  protected pickLoop(l: EcoLoop): void {
    this.pickedLoop.set(this.loopKey(l));
  }

  protected pickItem(id: string): void {
    this.pickedItem.set(id);
  }
}
