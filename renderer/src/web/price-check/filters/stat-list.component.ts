import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ConfigService } from '../../background/config.service';
import { IconsService } from '../../background/icons.service';
import { TPipe } from '../../i18n/i18n';
import { GameTextService } from '../game-text.service';
import { PriceCheckState } from '../price-check.state';
import { PriceService } from '../trade/price.service';
import type { StatFilter } from './interfaces';
import { NumFieldComponent } from './num-field.component';
import { MOD_KIND_ITEM, numberParts, tierTone } from '../../ui/mod-row';

@Component({
  selector: 'app-stat-list',
  imports: [TPipe, NumFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './stat-list.component.html',
  styleUrl: './stat-list.component.scss',
})
export class StatListComponent {
  protected state = inject(PriceCheckState);
  protected svc = inject(PriceService);
  protected game = inject(GameTextService);
  private cfg = inject(ConfigService);
  private icons = inject(IconsService);

  protected readonly stats = computed(() => {
    const all = this.state.plan()?.stats ?? [];
    return this.state.showHidden() ? all : all.filter((s) => !s.hidden);
  });

  // Row whose cut text is shown whole over the row (only when it does not fit).
  protected readonly fullAt = signal(-1);

  protected showFull(i: number, ev: Event): void {
    const tx = (ev.currentTarget as HTMLElement).querySelector('.tx');
    this.fullAt.set(tx && tx.scrollWidth > tx.clientWidth + 1 ? i : -1);
  }

  protected toggleStat(s: StatFilter): void {
    s.enabled = !s.enabled;
    this.state.touch();
  }

  protected setMin(s: StatFilter, v: string): void {
    s.min = v === '' ? null : Number(v);
    this.state.touch();
  }

  protected setMax(s: StatFilter, v: string): void {
    s.max = v === '' ? null : Number(v);
    this.state.touch();
  }

  protected setAny(s: StatFilter, any: boolean): void {
    s.anyOrigin = any;
    this.state.touch();
  }

  // Plain mods and properties need no mark; a checked fractured, crafted or desecrated mod already has its box.
  protected showsKind(s: StatFilter): boolean {
    const kind = s.origin ?? s.tag;
    return kind !== 'explicit' && kind !== 'property' && !(s.alt && s.enabled);
  }

  // Written only for the kinds that have neither an item icon nor the box.
  protected kindLabel(s: StatFilter): string {
    return s.alt || s.origin === 'corrupted' || ['property', 'explicit', 'pseudo', 'rune'].includes(s.tag) ? '' : 'price.tag.' + s.tag;
  }

  // '' = uses the symbol.
  protected statIcon(s: StatFilter): string {
    const o = s.origin ?? s.tag;
    return MOD_KIND_ITEM[o] ? this.icons.get(MOD_KIND_ITEM[o]) : '';
  }

  protected statGlyph(s: StatFilter): string {
    const o = s.origin ?? s.tag;
    return o === 'pseudo' ? 'Σ' : o === 'implicit' ? '◆' : o === 'enchant' ? '✦' : o === 'property' ? '▣' : o === 'sanctum' ? '✧' : '•';
  }

  protected readonly numberParts = numberParts;
  protected readonly tierTone = tierTone;

  protected oilsOf(s: StatFilter): { oils: { name: string; icon: string }[]; div: number | null } | null {
    const a = this.state.anoints();
    if (!a || s.tag !== 'enchant') return null;
    const ids = a.map[s.text.toLowerCase().trim()];
    if (!ids?.length) return null;
    const pt = this.cfg.config().ui?.gameNames === 'pt';
    const prices = this.svc.oilValues();
    let sum: number | null = 0;
    const oils = ids.map((i) => {
      const o = a.oils[i];
      const v = prices[o?.id ?? ''];
      sum = sum !== null && v !== undefined ? sum + v : null;
      return { name: o ? (pt ? o.pt : o.en) : '', icon: o?.icon ?? '' };
    });
    return { oils, div: sum };
  }
}
