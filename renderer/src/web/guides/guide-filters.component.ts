import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { GUIDE_CATEGORIES, GUIDE_LEVELS, type GuideCategory, type GuideLevel } from './guide-types';
import { GuidesState, type View } from './guides.state';

const CATEGORY_IMAGE: Readonly<Record<GuideCategory, string>> = {
  campanha: 'icons/game/waypoint.png',
  endgame: 'icons/misc/Waystone_Tier_15.png',
  farm: 'icons/ninja/currency-divine.png',
  crafting: 'icons/quest/Smithing_Tools.webp',
  economia: 'icons/ninja/currency-exalted.png',
};

@Component({
  selector: 'app-guide-filters',
  imports: [TPipe, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guide-filters.component.html',
  styleUrl: '../ui/library.scss',
})
export class GuideFiltersComponent {
  protected readonly state = inject(GuidesState);
  private readonly i18n = inject(I18n);

  protected readonly cats = computed<SelectOption[]>(() => [
    { value: 'all', label: this.i18n.t('guides.cat.all') },
    ...GUIDE_CATEGORIES.map((c) => ({ value: c, label: this.i18n.t('guides.cat.' + c), image: CATEGORY_IMAGE[c] })),
  ]);
  protected readonly levels = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('guides.cat.all') },
    ...GUIDE_LEVELS.map((l) => ({ value: l, label: this.i18n.t('guides.lvl.' + l) })),
  ]);
  protected readonly creators = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('guides.cat.all') },
    ...[...new Set(this.state.all().map((g) => g.creator))]
      .map((id) => ({ value: id, label: this.state.creator(id)?.name ?? id }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ]);
  protected readonly views = computed<SelectOption[]>(() => {
    const s = this.state.saved();
    const view = (id: View, n: number) => ({ value: id, label: `${this.i18n.t('guides.view.' + id)} (${n})` });
    return [{ value: 'all', label: this.i18n.t('guides.cat.all') }, view('fav', s.fav.length), view('later', s.later.length), view('recent', s.recent.length)];
  });

  protected setCat(c: string | number): void {
    this.state.cat.set(c as GuideCategory | 'all');
  }

  protected setLevel(l: string | number): void {
    this.state.level.set((l as GuideLevel) || null);
  }

  protected setCreator(id: string | number): void {
    this.state.creatorId.set(String(id));
  }

  protected setView(v: string | number): void {
    this.state.view.set(v as View);
  }

  protected clear(): void {
    this.state.query.set('');
    this.state.cat.set('all');
    this.state.level.set(null);
    this.state.creatorId.set('');
    this.state.view.set('all');
  }
}
