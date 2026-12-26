import { Injectable, computed, inject, resource } from '@angular/core';
import { PobService } from '../background/pob.service';
import { FollowGemData } from '../builds/follow/card/follow-gem-data';
import { I18n } from '../i18n/i18n';
import type { SelectOption } from '../ui/select.component';
import { dealsNoDamage, sheetNumber } from './pob-sheet';
import { PobUpgradeStore } from './pob-upgrade.store';

// The skill the damage is measured by, when the build's main one deals none.
@Injectable({ providedIn: 'root' })
export class UpgraderSkillService {
  private readonly pob = inject(PobService);
  private readonly store = inject(PobUpgradeStore);
  private readonly gems = inject(FollowGemData);
  private readonly i18n = inject(I18n);

  // '' when nothing was chosen, or when the build no longer has the chosen skill.
  readonly chosen = computed(() => this.pob.loadedBuild()?.build?.chosen_skill ?? '');
  readonly mute = computed(() => dealsNoDamage(this.pob.loadedBuild()));

  // PoB2 recalculates the build once per skill: only asked for when there is something to choose, never again for another choice.
  private readonly list = resource({
    params: () => {
      const p = this.pob.activeProfile();
      if (!p || !(this.mute() || this.chosen())) return undefined;
      return `${this.pob.pobConfig().pobPath}|${this.store.pastedAt()}|${p.context}|${p.itemSetId ?? ''}|${p.treeSetId ?? ''}|${p.loadoutId ?? ''}`;
    },
    loader: async () => {
      this.gems.load();
      const res = await this.pob.damageSkills();
      if (!res.ok) throw new Error(res.error);
      return res.data;
    },
  });
  readonly loading = computed(() => this.list.isLoading());
  readonly failed = computed(() => this.list.status() === 'error');
  readonly none = computed(() => this.list.hasValue() && !this.list.value().length);

  readonly options = computed<SelectOption[]>(() => {
    if (!this.list.hasValue()) return [];
    const skills = this.list.value().map((s) => ({ value: s.id, label: `${this.gems.name(s.name)} · ${sheetNumber(s.dps, this.i18n.locale())}` }));
    return this.chosen() ? [{ value: '', label: this.i18n.t('upg.skill.own') }, ...skills] : skills;
  });

  retry(): void {
    this.list.reload();
  }

  choose(id: string): void {
    void this.pob.updatePreset({ skillId: id });
  }
}
