import { ChangeDetectionStrategy, Component, Input, computed, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { MapInfo } from '../../parser/map-parser';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { I18n, TPipe } from '../i18n/i18n';
import { ItemHeadComponent } from './item-head.component';
import { ItemInfoState } from './item-info.state';
import { ItemMapModsComponent } from './item-map-mods.component';
import { modLabel } from './item-text';

const MIN_TILE_COLS = 4;

const STATE_CHIPS: { key: 'corrupted' | 'sanctified'; icon: string }[] = [
  { key: 'corrupted', icon: 'Vaal Orb' },
  { key: 'sanctified', icon: 'Omen of Sanctification' },
];

@Component({
  selector: 'app-item-verdict',
  host: { style: 'display: contents' },
  imports: [NgTemplateOutlet, TPipe, ItemHeadComponent, ItemMapModsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-verdict.component.html',
  styleUrls: ['./shared.scss', './item-verdict.component.scss'],
})
export class ItemVerdictComponent {
  private data = inject(DataService);
  private cfg = inject(ConfigService);
  private icons = inject(IconsService);
  private i18n = inject(I18n);
  protected readonly state = inject(ItemInfoState);
  @Input({ required: true }) mp!: MapInfo;

  protected readonly modLabel = modLabel;

  protected plural(key: string, n: number): string {
    return n === 1 ? key + '.one' : key;
  }

  // One line under the verdict: what makes it so.
  protected readonly why = computed(() => {
    const v = this.state.verdict();
    if (v.key.length) return this.i18n.t(this.plural('map.v.why', v.key.length), { n: v.key.length });
    if (v.kind === 'unid') return this.i18n.t('map.v.whyUnid');
    if (v.hiddenAvoid) return '';
    return this.i18n.t(v.missing.length ? 'map.v.whyMiss' : 'map.v.whyNone');
  });

  protected wayName(): string {
    return this.data.gameName('Waystone', 'items');
  }

  protected readonly chips = computed(() => {
    const mp = this.state.mapInfo();
    if (!mp) return [];
    return STATE_CHIPS.filter((c) => mp[c.key]).map((c) => ({
      key: c.key,
      src: this.icons.get(c.icon),
      label: this.data.term(c.key, true),
    }));
  });

  protected readonly stats = computed(() => this.state.tiles().map((x) => ({ label: this.data.term(x.term), value: x.value, ok: x.ok })));

  // Four columns as before; more only when starred properties need them.
  protected readonly statCols = computed(() => `repeat(${Math.max(MIN_TILE_COLS, this.stats().length)}, minmax(0, 1fr))`);

  protected stars(n: number): string {
    return '★'.repeat(Math.max(0, Math.min(3, n)));
  }

  protected readonly profiles = computed(() => {
    const mi = this.cfg.config().mapInfo;
    // The default risk profile is stored as 'Padrão'.
    const risk = mi.profile || 'Padrão';
    return { risk: risk === 'Padrão' ? this.i18n.t('map.profile.default') : risk, farm: mi.farmProfile || 'Currency' };
  });
}
