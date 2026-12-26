import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { WaystoneTradeService } from '../map-check/waystone-trade.service';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { RegexItemPicComponent } from './regex-item-pic.component';
import { SEARCH_LIMIT } from './regex';
import { ModTradeService } from './mod-trade.service';

type PanelChipState = 'base' | 'want' | 'avoid';

export interface PanelChip {
  id: string;
  name: string;
  state: PanelChipState;
  min?: number;
}

export interface PanelPic {
  id: string;
  item: string;
  icon: string;
}

export interface PanelRarity {
  id: string;
  name: string;
  on: boolean;
}

export interface PanelNumber {
  id: string;
  label: string;
  value: number;
  max: number;
}

export interface PanelNumberChange {
  id: string;
  value: number;
}

export type PanelNeed = 'all' | 'atleast' | 'any' | 'affix';

export interface PanelNeedChange {
  mode: PanelNeed;
  n: number;
}

export type PanelDone = '' | 'copy' | 'save' | 'star';

const MAX_PICS = 3;

@Component({
  selector: 'app-regex-search-panel',
  imports: [BusyDirective, TPipe, IconComponent, RegexItemPicComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-search-panel.component.html',
  styleUrl: './regex-search-panel.component.scss',
})
export class RegexSearchPanelComponent {
  readonly name = input('');
  readonly namePlaceholder = input('');
  readonly chips = input<readonly PanelChip[]>([]);
  // Pictures of the chosen equipment.
  readonly pics = input<readonly PanelPic[]>([]);
  readonly rarities = input<readonly PanelRarity[]>([]);
  readonly numbers = input<readonly PanelNumber[]>([]);
  readonly need = input<PanelNeed>('all');
  readonly needN = input(2);
  readonly allowAtLeast = input(true);
  readonly allowAffix = input(false);
  readonly text = input('');
  readonly over = input(false);
  // Names of the picks that did not fit in the regex.
  readonly cut = input<readonly string[]>([]);
  // Names of the picks the trade site does not have.
  readonly skipped = input<readonly string[]>([]);
  readonly warnings = input<readonly string[]>([]);
  readonly trade = input(false);
  readonly canTrade = input(false);
  readonly busy = input(false);
  readonly tradeNote = input('');
  readonly done = input<PanelDone>('');
  readonly canClear = input(false);

  readonly copy = output<void>();
  readonly save = output<boolean>();
  readonly openTrade = output<void>();
  readonly needChange = output<PanelNeedChange>();
  readonly nameChange = output<string>();
  readonly removeChip = output<string>();
  readonly clear = output<void>();
  readonly toggleRarity = output<string>();
  readonly numberChange = output<PanelNumberChange>();

  private readonly site = inject(WaystoneTradeService);
  private readonly names = inject(DataService);
  protected readonly tradeSvc = inject(ModTradeService);

  protected readonly limit = SEARCH_LIMIT;
  protected readonly anyFilter = computed(() => this.rarities().some((r) => r.on) || this.numbers().some((f) => f.value > 0));
  // The "+n" takes the place of the last picture.
  protected readonly shownPics = computed(() => (this.pics().length > MAX_PICS ? this.pics().slice(0, MAX_PICS - 1) : this.pics()));
  protected readonly morePics = computed(() => this.pics().length - this.shownPics().length);
  protected readonly wantCount = computed(() => this.chips().filter((c) => c.state === 'want').length);
  protected readonly hasAvoid = computed(() => this.chips().some((c) => c.state === 'avoid'));
  protected readonly showNeed = computed(() => this.wantCount() >= 2);
  protected readonly n = computed(() => Math.max(1, Math.min(this.wantCount(), this.needN())));
  protected readonly fill = computed(() => Math.min(100, (this.text().length / this.limit) * 100));
  protected readonly canUse = computed(() => !!this.text() && !this.over());

  protected readonly leagueOptions = computed<SelectOption[]>(() => {
    const cur = this.tradeSvc.league();
    const opts = this.tradeSvc.leagues().map((l) => ({ value: l.id, label: l.text }));
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  protected readonly currencyOptions = computed<SelectOption[]>(() => {
    const opts = this.tradeSvc.currencies().map((c) => ({ value: c.id, label: this.names.gameName(c.text), image: this.site.currencyImage(c) }));
    const cur = this.tradeSvc.price().currency;
    return opts.some((o) => o.value === cur) ? opts : [{ value: cur, label: cur }, ...opts];
  });

  protected setNeed(mode: PanelNeed): void {
    this.needChange.emit({ mode, n: this.n() });
  }

  protected setN(value: string): void {
    const n = Math.max(1, Math.min(this.wantCount(), Math.floor(Number(value) || 1)));
    this.needChange.emit({ mode: 'atleast', n });
  }

  protected setNumber(f: PanelNumber, n: number): void {
    this.numberChange.emit({ id: f.id, value: Math.max(0, Math.min(f.max, n)) });
  }

  protected typeNumber(f: PanelNumber, el: HTMLInputElement): void {
    const n = Math.max(0, Math.min(f.max, Math.floor(Number(el.value) || 0)));
    if (el.value && Number(el.value) !== n) el.value = String(n || '');
    this.setNumber(f, n);
  }

  protected setMax(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const max = Math.max(0, Number(el.value) || 0);
    this.tradeSvc.setPrice({ max });
    el.value = max ? String(max) : '';
  }
}
