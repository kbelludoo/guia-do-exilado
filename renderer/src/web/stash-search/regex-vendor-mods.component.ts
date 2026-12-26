import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { GROUP_ICON } from './regex';
import { RegexState } from './regex.state';
import { VENDOR_GROUPS, VendorGroup, optionAllowed } from './vendor-regex';

@Component({
  selector: 'app-regex-vendor-mods',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-vendor-mods.component.html',
  styleUrls: ['./regex-picks.scss', './regex-vendor-mods.component.scss'],
})
export class RegexVendorModsComponent {
  protected readonly state = inject(RegexState);
  protected readonly moveOptions = [0, 10, 15, 20, 25, 30];
  protected readonly icon = GROUP_ICON;

  protected readonly onlyMarked = signal(false);
  protected readonly markedCount = computed(() => {
    const cls = this.state.classes();
    const mods = VENDOR_GROUPS.filter((g) => g.id !== 'rarity').flatMap((g) => g.options.filter((o) => optionAllowed(cls, g.id, o.id) && this.state.isOn(g.id, o.id)));
    return mods.length + (this.state.moveSpeed() ? 1 : 0);
  });

  // Rarity stays in the search panel.
  protected readonly modsFiltered = computed(() => {
    const q = this.state.modQuery().trim().toLowerCase();
    const groups = ['damage', 'defmods', 'res', 'speed', 'skills', 'attr', 'other', 'defence', 'props']
      .map((id) => VENDOR_GROUPS.find((g) => g.id === id))
      .filter((g): g is VendorGroup => !!g);
    const cls = this.state.classes();
    const only = this.onlyMarked();
    return groups
      .map((g) => ({ ...g, options: g.options.filter((o) => optionAllowed(cls, g.id, o.id) && (!only || this.state.isOn(g.id, o.id)) && (!q || o.en.toLowerCase().includes(q) || o.pt.toLowerCase().includes(q))) }))
      .filter((g) => g.options.length);
  });

  protected allOn(g: VendorGroup): boolean {
    return g.options.length > 0 && g.options.every((o) => this.state.isOn(g.id, o.id));
  }

  protected toggleAll(g: VendorGroup): void {
    const on = !this.allOn(g);
    this.state.options.update((s) => {
      const n = new Set(s);
      for (const o of g.options) on ? n.add(g.id + ':' + o.id) : n.delete(g.id + ':' + o.id);
      return n;
    });
  }

  // Nothing is hidden or reordered.
  private readonly ctx = computed(() => {
    const cls = this.state.classes();
    const spell = ['wands', 'sceptres', 'staves', 'foci'].some((c) => cls.has(c));
    const attack = ['bows', 'crossbows', 'spears', 'claws', 'daggers', 'flails', 'maces1', 'maces2', 'qstaves', 'talismans', 'swords1', 'swords2', 'axes1', 'axes2'].some((c) => cls.has(c));
    const armour = ['helmets', 'body', 'gloves', 'boots', 'shields', 'tower', 'crest', 'targes', 'bucklers'].some((c) => cls.has(c));
    const jewel = ['amulets', 'rings', 'belts'].some((c) => cls.has(c));
    const hot = new Set<string>();
    if (spell) ['damage:spelldmg', 'speed:cspd', 'skills:spell', 'skills:anyskill', 'defmods:mana', 'defmods:spirit'].forEach((k) => hot.add(k));
    if (attack) ['damage:flatphys', 'damage:flatele', 'damage:incphys', 'speed:aspd', 'speed:crit', 'skills:anyskill'].forEach((k) => hot.add(k));
    if (armour) ['defence:ar', 'defence:ev', 'defence:es', 'defmods:life', 'defmods:esmod'].forEach((k) => hot.add(k));
    if (jewel) ['defmods:life', 'defmods:spirit', 'attr:str', 'attr:dex', 'attr:int'].forEach((k) => hot.add(k));
    if (armour || jewel) ['res:fire', 'res:cold', 'res:light', 'res:chaos', 'res:allres'].forEach((k) => hot.add(k));
    if (cls.has('boots')) hot.add('move');
    return hot;
  });

  protected isHot(group: string, id: string): boolean {
    return this.ctx().has(group + ':' + id);
  }

  protected readonly moveHot = computed(() => this.ctx().has('move'));
}
