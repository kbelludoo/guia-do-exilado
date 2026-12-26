import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { ComparePresentation, PobEvaluateData } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { ItemArtService } from '../item-check/item-art.service';
import { IconComponent } from '../ui/icon.component';
import { isPtItemText } from '../../parser/item-lang';
import { CompareMedalComponent } from './compare-medal.component';
import type { ChangeRow } from './change-rows.component';
import { pickSlot, resistViews, rowView, scoreOf, sortRows, verdictTitle, verdictTone, warningViews } from './compare-model';
import { itemTitle, slotLabel, stripBase } from './compare-text';
import { compactRows, pobLines } from './compare-view';
import { readItemText } from './item-text';

// Damage is written in full below this.
const COMPACT_FROM = 10_000_000;

// Ctrl+Shift+C: the equipped item against the copied one.
@Component({
  selector: 'app-compare-card',
  imports: [TPipe, NgTemplateOutlet, IconComponent, CompareMedalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './compare-card.component.html',
  styleUrl: './compare-card.component.scss',
})
export class CompareCardComponent {
  private i18n = inject(I18n);
  private art = inject(ItemArtService);

  readonly data = input.required<PobEvaluateData>();
  // The copied text: a Portuguese copy keeps its own name (PoB2 only knows the English one).
  readonly raw = input('');
  // Empty = the recommended slot.
  readonly selected = model('');
  readonly expanded = model(false);

  protected readonly slots = computed(() => this.data().slots ?? []);
  protected readonly active = computed(() => pickSlot(this.data(), this.selected()));
  protected readonly pres = computed<ComparePresentation | null>(() => this.active()?.presentation ?? this.data().presentation ?? null);

  protected readonly tone = computed(() => verdictTone(this.pres()));
  protected readonly verdict = computed(() => verdictTitle(this.i18n, this.pres()));
  protected readonly score = computed(() => scoreOf(this.pres()));
  protected readonly rarity = computed(() => String(this.pres()?.rarity || 'normal').toLowerCase());

  protected readonly newName = computed(() => {
    const raw = this.raw();
    const copied = raw && isPtItemText(raw) ? readItemText(raw)?.name : '';
    const p = this.pres();
    return copied || (p ? itemTitle(p).name : '');
  });

  protected readonly newImage = computed(() => {
    const p = this.pres();
    return p ? this.art.named(itemTitle(p).name, p.base_type, p.rarity) : '';
  });

  private readonly equipped = computed(() => {
    const p = this.pres();
    const base = p?.compared_against?.base_type || '';
    // PoB2 names an empty slot in English in baseline_line: only used when there is no compared_against.
    const name = p?.compared_against ? p.compared_against.name : p?.baseline_line;
    return { name: stripBase(name || '', base), base };
  });
  protected readonly oldName = computed(() => this.equipped().name || this.i18n.t('compare.emptySlot'));
  // PoB2 does not say its rarity: a known unique's name brings its own picture, else the base's.
  protected readonly oldImage = computed(() => {
    const { name, base } = this.equipped();
    return name ? this.art.named(name, base) : '';
  });

  private readonly short = computed(() => compactRows(this.pres()?.rows ?? [], this.active()?.pob_slot ?? ''));
  protected readonly rows = computed<ChangeRow[]>(() => this.short().map((r) => rowView(this.i18n, r, COMPACT_FROM)));
  // Resistances have their own boxes.
  protected readonly moreRows = computed<ChangeRow[]>(() =>
    sortRows((this.pres()?.rows ?? []).filter((r) => !r.key.endsWith('_res') && !this.short().includes(r))).map((r) => rowView(this.i18n, r, COMPACT_FROM)),
  );

  protected readonly resists = computed(() => resistViews(this.i18n, this.pres()));
  protected readonly warnings = computed(() => warningViews(this.i18n, this.pres()));
  protected readonly lines = computed(() => pobLines(this.pres()?.pob_lines, this.i18n.locale()));
  protected readonly moreCount = computed(() => this.moreRows().length + this.lines().length);

  constructor() {
    this.art.load();
  }

  protected slotName(label: string): string {
    return slotLabel(this.i18n, label);
  }
}
