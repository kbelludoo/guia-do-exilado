import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { modifiersPage } from '../../parser/item-parser';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { I18n } from '../i18n/i18n';
import { GameTextService } from '../price-check/game-text.service';
import { IconComponent } from '../ui/icon.component';
import { ItemHeadComponent } from './item-head.component';
import { ItemInfoState } from './item-info.state';
import { ItemLangService } from './item-lang.service';
import { countParts } from './item-text';
import { ItemTiersComponent } from './item-tiers.component';

const DEFENCES = new Set(['Armour', 'Evasion Rating', 'Energy Shield', 'Spirit']);
// The Portuguese client writes only "Evasão".
const defenceName = (label: string) => (label === 'Evasion' ? 'Evasion Rating' : label);

@Component({
  selector: 'app-item-tiles',
  host: { style: 'display: contents' },
  imports: [IconComponent, ItemHeadComponent, ItemTiersComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-tiles.component.html',
  styleUrls: ['./shared.scss', './item-tiles.component.scss'],
})
export class ItemTilesComponent {
  private i18n = inject(I18n);
  private lang = inject(ItemLangService);
  private cfg = inject(ConfigService);
  private data = inject(DataService);
  private game = inject(GameTextService);
  protected readonly state = inject(ItemInfoState);

  protected readonly tiles = computed(() => {
    const it = this.state.item();
    if (!it) return [];
    const main = it.rarity === 'Unique' || !it.base ? it.name : it.base;
    const modsPage = modifiersPage(it);
    const list = [
      { id: 'wiki', icon: 'book', label: this.i18n.t('item.tile.wiki'), enabled: !!main },
      { id: 'db', icon: 'database', label: 'PoE2DB', enabled: !!main },
      { id: 'mods', icon: 'scroll', label: this.i18n.t('item.tile.mods'), enabled: !!modsPage },
      ...(this.state.simulable() ? [{ id: 'sim', icon: 'sliders', label: this.i18n.t('item.tile.simulator'), enabled: true }] : []),
      { id: 'craft', icon: 'hammer', label: 'Craft of Exile', enabled: true },
    ];
    if (this.cfg.config().pob?.enabled) list.push({ id: 'upgrade', icon: 'search', label: this.i18n.t('item.tile.upgrade'), enabled: true });
    return list;
  });

  protected readonly name = computed(() => this.state.head().names[0] ?? '');

  // Line over the name: the base, or the item class when the name says it all.
  protected readonly kicker = computed(() => {
    const h = this.state.head();
    const base = this.state.item()?.base ?? '';
    const own = h.names[1] ?? (base ? this.data.gameName(base, 'bases') : '');
    return own && own !== h.names[0] ? own : h.itemClass;
  });

  protected readonly plate = computed(() => {
    const lvl = this.state.item()?.itemLevel;
    return lvl ? this.i18n.t('price.th.ilvl') + ' ' + lvl : '';
  });

  protected readonly room = computed(() => {
    const r = this.state.tierView()?.room;
    return r ? countParts(this.i18n.t('tiers.room', { p: r.prefixes, s: r.suffixes, max: r.max })) : [];
  });

  protected readonly defences = computed(() =>
    (this.state.item()?.properties ?? []).filter((p) => DEFENCES.has(defenceName(p.label))).map((p) => ({ label: this.game.label(defenceName(p.label)), value: p.value })),
  );

  protected openTile(id: string): void {
    const it = this.state.item();
    if (!it) return;
    const wiki = (page: string) => 'https://www.poe2wiki.net/index.php?search=' + encodeURIComponent(page);
    const db = (page: string) => 'https://poe2db.tw/us/' + encodeURIComponent(page.replace(/ /g, '_'));
    const main = it.rarity === 'Unique' || !it.base ? it.name : it.base;
    if (id === 'wiki' && main) void bridge.files.openExternal(wiki(main));
    else if (id === 'db' && main) void bridge.files.openExternal(db(main));
    else if (id === 'mods') void bridge.files.openExternal(db(modifiersPage(it)) + '#ModifiersCalc');
    else if (id === 'sim') bridge.item.openInSimulator(this.lang.translate(this.state.raw())); // the simulator data is in English
    else if (id === 'craft') void bridge.item.craftOfExile(this.lang.translate(this.state.raw())); // Craft of Exile imports the English text
    else if (id === 'upgrade') bridge.pobTrader.openFromItem(this.lang.translate(this.state.raw())); // PoB2 reads the English text
    bridge.item.hide();
  }
}
