import { Injectable, computed, inject, resource, signal } from '@angular/core';
import { modifiersPage, parseItem } from '../../parser/item-parser';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { canSimulate } from '../craft/craft-import';
import { I18n } from '../i18n/i18n';
import { MapInfoService } from '../map-check/map-info.service';
import { mapVerdict, statTiles } from '../map-check/map-verdict';
import { ItemLangService } from './item-lang.service';
import { copiedHead } from './item-text';
import { tierView } from './item-tiers-view';
import { classTiers, craftIndex, craftSlug } from './mod-tiers-data';

@Injectable()
export class ItemInfoState {
  private i18n = inject(I18n);
  private lang = inject(ItemLangService);
  private maps = inject(MapInfoService);
  private cfg = inject(ConfigService);

  readonly raw = signal('');
  readonly langError = signal('');
  readonly item = computed(() => parseItem(this.lang.translate(this.raw())));
  readonly head = computed(() => copiedHead(this.raw()));
  unsub: (() => void) | null = null;
  ro: ResizeObserver | null = null;

  private readonly slug = computed(() => {
    const it = this.item();
    return it && this.cfg.config().itemInfo.tiers !== false ? craftSlug(modifiersPage(it)) : '';
  });
  private readonly index = resource({ params: () => this.slug() || undefined, loader: ({ params }) => classTiers(params) });

  private readonly craftClasses = resource({ loader: () => craftIndex().then((ix) => ix?.classes ?? []) });
  readonly simulable = computed(() => {
    const it = this.item();
    return !!it && canSimulate(it, this.craftClasses.value() ?? []);
  });

  // Tier and roll of each modifier; null = nothing to show or turned off.
  readonly tierView = computed(() => {
    const it = this.item();
    if (!it || this.cfg.config().itemInfo.tiers === false) return null;
    const v = tierView(it, this.raw(), this.index.value() ?? null);
    return v.rows.length ? v : null;
  });

  // Same options as the stash search of the Maps tab.
  private readonly prefs = computed(() => this.maps.searchPrefs());

  readonly mapInfo = computed(() => {
    const it = this.item();
    if (!it || !this.cfg.config().mapInfo.enabled || !this.maps.isMap(it)) return null;
    return this.maps.parse(it, this.prefs().round);
  });

  readonly expanded = signal(false);

  private readonly mapSearch = computed(() => this.maps.searchBy(this.prefs()));

  readonly verdict = computed(() => {
    const mp = this.mapInfo();
    if (!mp) return { key: [], wanted: [], rest: [], missing: [], hiddenAvoid: 0, kind: 'good' as const };
    return mapVerdict(mp, this.maps.profileNow(), this.prefs(), this.mapSearch());
  });

  readonly allWanted = computed(() => this.prefs().all);

  readonly tiles = computed(() => {
    const mp = this.mapInfo();
    return mp ? statTiles(mp, this.maps.profileNow()) : [];
  });

  readonly status = computed(() => {
    const kind = this.verdict().kind;
    return { kind, title: this.mapInfo() ? this.i18n.t('map.st.' + kind + 't') : '' };
  });

  interactive(on: boolean): void {
    bridge.item.interactive(on);
  }
}
