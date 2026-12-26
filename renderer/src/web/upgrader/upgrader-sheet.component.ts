import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { sheetResists, sheetStats } from './pob-sheet';
import { SkillChoiceComponent } from './skill-choice.component';
import { UpgraderGearService } from './upgrader-gear.service';
import { UpgraderSkillService } from './upgrader-skill.service';

const BIG = ['dps', 'ehp'];
type PresetPatch = Parameters<PobService['updatePreset']>[0];

@Component({
  selector: 'app-upgrader-sheet',
  imports: [TPipe, SelectComponent, SkillChoiceComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './upgrader-sheet.component.html',
  styleUrl: './upgrader-sheet.component.scss',
})
export class UpgraderSheetComponent {
  protected readonly pob = inject(PobService);
  protected readonly gear = inject(UpgraderGearService);
  protected readonly skill = inject(UpgraderSkillService);
  private readonly i18n = inject(I18n);

  private readonly stats = computed(() => {
    const s = sheetStats(this.pob.loadedBuild(), this.i18n);
    return [...s.off, ...s.def];
  });
  protected readonly big = computed(() => BIG.flatMap((k) => this.stats().find((s) => s.key === k) ?? []));
  protected readonly rows = computed(() => {
    const by = new Map(this.stats().map((s) => [s.key, s]));
    return ['life', 'es', 'mana', 'armour', 'evasion', 'maxhit', 'crit', 'speed'].flatMap((k) => by.get(k) ?? []);
  });
  protected readonly resists = computed(() => sheetResists(this.pob.loadedBuild(), this.i18n));

  // Sets saved inside the pasted build; each select only shows when there is a choice.
  protected readonly setups = computed(() =>
    [
      { id: 'itemSet', key: 'itemSetId', options: this.options(this.pob.presets()?.item_sets?.item_sets), value: this.gear.itemSetId() },
      { id: 'treeSet', key: 'treeSetId', options: this.options(this.pob.presets()?.tree_sets?.tree_sets), value: this.gear.treeSetId() },
      { id: 'loadout', key: 'loadoutId', options: this.loadouts(), value: String(this.pob.activeProfile()?.loadoutId || this.pob.presets()?.loadouts?.active || '') },
    ].filter((s) => s.options.length > 1),
  );

  protected change(key: string, value: string | number): void {
    void this.pob.updatePreset({ [key]: String(value) } as PresetPatch);
  }

  private options(rows: { id: string; title?: string; name?: string }[] | undefined): SelectOption[] {
    return (rows ?? []).map((s) => ({ value: String(s.id), label: String(s.title || s.name || s.id) }));
  }

  private loadouts(): SelectOption[] {
    return (this.pob.presets()?.loadouts?.loadouts ?? []).flatMap((entry): SelectOption[] => {
      if (typeof entry === 'string') return entry ? [{ value: entry, label: entry }] : [];
      const o = (entry ?? {}) as Record<string, unknown>;
      const value = String(o['id'] ?? o['name'] ?? o['title'] ?? '');
      return value ? [{ value, label: String(o['name'] ?? o['title'] ?? value) }] : [];
    });
  }
}
