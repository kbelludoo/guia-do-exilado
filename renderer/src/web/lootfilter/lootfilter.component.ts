import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, effect, inject, viewChild } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { SlideIndicatorDirective } from '../ui/slide-indicator.directive';
import { LootfilterAuthorComponent } from './lootfilter-author.component';
import { LootfilterChangesComponent } from './lootfilter-changes.component';
import { LootfilterHelpComponent } from './lootfilter-help.component';
import { LootfilterSearchComponent } from './lootfilter-search.component';
import { LootfilterTiersComponent } from './lootfilter-tiers.component';
import { FilterScreen, LootfilterState, TierShow } from './lootfilter.state';

interface Tab {
  id: FilterScreen;
  icon: string;
  label: string;
  count: number;
}

const titleCase = (code: string): string =>
  code
    .toLowerCase()
    .split('-')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');

// Written as FilterBlade shows them, in both languages, so the player finds the same name there.
const strictnessName = (code: string): string => {
  const plain = code.replace(/^\d+-/, '');
  return plain === 'SEMI-STRICT' ? 'Semi-Strict' : titleCase(plain);
};

@Component({
  selector: 'app-lootfilter',
  imports: [BusyDirective, TPipe, IconComponent, SelectComponent, SlideIndicatorDirective, LootfilterTiersComponent, LootfilterSearchComponent, LootfilterChangesComponent, LootfilterHelpComponent, LootfilterAuthorComponent],
  providers: [LootfilterState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lootfilter.component.html',
  styleUrls: ['./shared.scss', './lootfilter.component.scss'],
})
export class LootfilterComponent implements OnInit {
  private i18n = inject(I18n);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly state = inject(LootfilterState);
  protected readonly shows: readonly TierShow[] = ['all', 'shown', 'hidden'];
  // Its refresh button sits in the top bar.
  protected readonly author = viewChild(LootfilterAuthorComponent);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  // A filter is chosen: the changes and the Apply button make sense.
  protected readonly ready = computed(() => this.state.loaded() && !!this.state.status()?.gameDir && !!this.state.status()?.active);

  protected readonly tabs = computed<Tab[]>(() => {
    const changes = this.state.view()?.intents.length ?? 0;
    const all: Tab[] = [
      { id: 'adjust', icon: 'sliders', label: 'lf.tab.adjust', count: 0 },
      { id: 'changes', icon: 'list', label: 'lf.changes', count: changes },
      { id: 'author', icon: 'shield', label: 'lf.zh.title', count: 0 },
      { id: 'help', icon: 'help', label: 'lf.howTo', count: 0 },
    ];
    return this.ready() ? all : all.filter((t) => t.id !== 'changes');
  });

  protected readonly toApply = computed(() => {
    const st = this.state.status();
    return st?.pending ? st.changes : 0;
  });

  // The first item of the category that has a picture.
  protected readonly images = computed(() => {
    const map = new Map<string, string>();
    for (const g of this.state.groups()) {
      const base = g.tiers.flatMap((t) => t.bases).find((b) => this.state.icons.get(b));
      if (base) map.set(g.id, this.state.icons.get(base));
    }
    return map;
  });

  // The version only tells apart filters with the same name; the chosen one shows it below.
  protected readonly filterOptions = computed<SelectOption[]>(() => {
    const online = this.state.status()?.online ?? [];
    return online.map((f) => ({ value: f.file, label: f.version && online.some((o) => o !== f && o.name === f.name) ? `${f.name} (${f.version})` : f.name }));
  });

  protected readonly appliedText = computed(() => {
    const st = this.state.status();
    const version = st?.online.find((f) => f.file === st.active?.file)?.version;
    const time = st?.appliedAt && new Date(st.appliedAt).toLocaleTimeString(this.i18n.locale(), { hour: '2-digit', minute: '2-digit' });
    return [version, time ? this.i18n.t('lf.appliedAt', { time }) : this.i18n.t('lf.neverApplied')].filter(Boolean).join(' · ');
  });

  // Strictness and style come from the filter header; changing them stays on FilterBlade.
  protected readonly aboutFilter = computed(() => {
    const st = this.state.status();
    const v = this.state.view();
    const out = st ? [this.i18n.t('lf.localName', { name: st.localName })] : [];
    if (v?.strictness) out.push(this.i18n.t('lf.strictness', { name: strictnessName(v.strictness) }));
    if (v?.style) out.push(this.i18n.t('lf.style', { name: v.style === 'DEFAULT' ? this.i18n.t('lf.styleDefault') : titleCase(v.style) }));
    return out.join('\n');
  });

  constructor() {
    this.keepFocus();
    // Each category starts at its top.
    effect(() => {
      this.state.open();
      const el = this.scroller()?.nativeElement;
      if (el) el.scrollTop = 0;
    });
  }

  // A control locked while the app works loses the focus: give it back, or to the tier it was in.
  private keepFocus(): void {
    let control: HTMLButtonElement | null = null;
    let tier = '';
    effect(() => {
      if (this.state.busy()) {
        control = this.host.nativeElement.contains(document.activeElement) ? (document.activeElement as HTMLButtonElement) : null;
        tier = control?.closest<HTMLElement>('[data-tier]')?.dataset['tier'] ?? '';
        return;
      }
      const back = control;
      control = null;
      if (!back) return;
      setTimeout(() => {
        if (document.activeElement !== document.body) return;
        const title = tier ? this.host.nativeElement.querySelector<HTMLElement>(`[data-tier="${CSS.escape(tier)}"] .title`) : null;
        (back.isConnected && !back.disabled ? back : title)?.focus({ preventScroll: true });
      });
    });
  }

  ngOnInit(): void {
    void this.state.start();
  }

  protected openGroup(id: string): void {
    this.state.query.set('');
    this.state.open.set(id);
  }
}
