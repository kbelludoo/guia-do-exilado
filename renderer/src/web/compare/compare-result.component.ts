import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { ComparePresentation, PobEvaluateData } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { ChangeRowsComponent, type ChangeRow } from './change-rows.component';
import { pickSlot, resistViews, rowView, scoreOf, sortRows, verdictTitle, verdictTone, warningViews } from './compare-model';
import { isChanged, pobLines, summaryText } from './compare-view';

const RES_ICON: Record<string, string> = { fire: 'flame', cold: 'snowflake', lightning: 'bolt', chaos: 'skull' };
const KEY_METRICS = ['primary_offense', 'ehp'];

// Comparison inside the Upgrader (the overlay has its own card: compare-card.component).
@Component({
  selector: 'app-compare-result',
  imports: [TPipe, IconComponent, ChangeRowsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './compare-result.component.html',
  styleUrl: './compare-result.component.scss',
})
export class CompareResultComponent {
  private i18n = inject(I18n);

  readonly data = input.required<PobEvaluateData>();
  // Empty = the recommended slot.
  readonly selected = input('');
  protected readonly pobOpen = signal(false);
  protected readonly resIcon = RES_ICON;

  protected readonly pres = computed<ComparePresentation | null>(() => pickSlot(this.data(), this.selected())?.presentation ?? this.data().presentation ?? null);
  protected readonly verdictTone = computed(() => verdictTone(this.pres()));
  protected readonly verdictTitle = computed(() => verdictTitle(this.i18n, this.pres()));
  protected readonly scoreValue = computed(() => scoreOf(this.pres()));
  protected readonly resists = computed(() => resistViews(this.i18n, this.pres()));
  protected readonly warnings = computed(() => warningViews(this.i18n, this.pres()));
  protected readonly summary = computed(() => summaryText(this.i18n, this.pres()?.rows ?? []));
  protected readonly lines = computed(() => pobLines(this.pres()?.pob_lines, this.i18n.locale()));

  // Damage and effective life always, the rest only when it changes; resistances have their own tiles.
  protected readonly rows = computed<ChangeRow[]>(() => {
    const all = this.pres()?.rows ?? [];
    const key = KEY_METRICS.flatMap((k) => all.find((r) => r.key === k) ?? []);
    const rest = sortRows(all.filter((r) => !KEY_METRICS.includes(r.key) && !r.key.endsWith('_res') && isChanged(r)));
    return [...key, ...rest].map((r) => rowView(this.i18n, r));
  });
}
