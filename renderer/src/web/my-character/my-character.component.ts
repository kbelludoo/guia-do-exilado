import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { CHARACTER_PROFILE_ID, PobService } from '../background/pob.service';
import { FollowGemData } from '../builds/follow/card/follow-gem-data';
import { FollowDollComponent } from '../builds/follow/follow-doll.component';
import { FollowGemsComponent } from '../builds/follow/follow-gems.component';
import { FollowTreeComponent } from '../builds/follow/follow-tree.component';
import { FollowService } from '../builds/follow/follow.service';
import { I18n, TPipe } from '../i18n/i18n';
import { nodeFor } from '../passive-tree/node-for';
import { classArt } from '../ui/class-art';
import { IconComponent } from '../ui/icon.component';
import { characterDiff, type CharacterDiff } from './character-diff';
import { DEMO_CHARACTER } from './character-demo';
import { CharacterPasteComponent } from './character-paste.component';
import { CharacterService } from './character.service';

type DiffRowId = 'gems' | 'notables' | 'small' | 'extra';
interface DiffRow {
  id: DiffRowId;
  label: string;
  count: number;
  bad: boolean;
  icon: string;
  // Art in the place of the icon, when there is one.
  img?: string;
  // What the row has, shown while it is closed.
  names: string;
}

@Component({
  selector: 'app-my-character',
  imports: [NgTemplateOutlet, TPipe, IconComponent, RouterLink, CharacterPasteComponent, FollowDollComponent, FollowGemsComponent, FollowTreeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './my-character.component.html',
  styleUrls: ['../patrimony/patrimony.component.scss', '../builds/follow/follow-side.scss', './my-character.component.scss'],
})
export class MyCharacterComponent {
  protected readonly pob = inject(PobService);
  protected readonly character = inject(CharacterService);
  protected readonly follow = inject(FollowService);
  private readonly data = inject(DataService);
  private readonly gems = inject(FollowGemData);
  private readonly i18n = inject(I18n);

  protected readonly confirmRemove = signal(false);
  protected readonly pasting = signal(false);
  private readonly opened = signal<ReadonlySet<DiffRowId>>(new Set<DiffRowId>(['gems']));

  // Browser test: #/meu-personagem?demo=1 shows a sample character (character-demo.ts).
  private readonly demo = !bridge.isElectron && /[?&]demo=1\b/.test(location.hash);
  private readonly demoPastedAt = Date.now();
  protected readonly active = computed(() => this.demo || this.character.active());
  protected readonly pastedDate = computed(() => (this.demo ? this.character.formatDate(this.demoPastedAt) : this.character.pastedDate()));

  private readonly info = computed(() => (this.demo ? DEMO_CHARACTER : this.character.info()));
  // The ascendancy names the character; the class stands in while there is none.
  protected readonly classTitle = computed(() => {
    const c = this.info();
    return c ? this.data.gameName(c.ascendancy || c.className, 'classes') : '';
  });
  protected readonly classLine = computed(() => {
    const c = this.info();
    return c?.ascendancy ? this.data.gameName(c.className, 'classes') : '';
  });
  protected readonly portrait = computed(() => {
    const c = this.info();
    return c ? classArt(c.className, c.ascendancy ?? '') : null;
  });
  protected readonly levelText = computed(() => {
    const level = this.info()?.level;
    return level ? `${this.i18n.t('level.char')} ${level}` : '';
  });

  private readonly stage = computed(() => {
    const b = this.follow.build();
    return b ? (b.stages[Math.max(0, this.follow.current())] ?? null) : null;
  });

  // Re-read when the code is pasted again or the followed build or its stage changes.
  // The character info is a new object on every settings save; only a new paste loads the panels again.
  private readonly pastedAt = computed(() => this.character.info()?.pastedAt ?? 0);
  private readonly diffData = resource({
    params: () => {
      const pastedAt = this.pastedAt();
      if (!this.active() || (!bridge.isElectron && !this.demo)) return undefined;
      return { pastedAt, stage: this.stage(), kind: this.follow.build()?.source.kind ?? null };
    },
    loader: async ({ params }): Promise<CharacterDiff | null> => {
      const res = await this.pob.buildData(CHARACTER_PROFILE_ID);
      if (!res.ok) return null;
      const spec = res.data.treeSpecs.find((s) => s.active) ?? res.data.treeSpecs[0];
      const tree = spec && params.stage?.tree ? await this.pob.pob2Tree(spec.treeVersion || undefined).then((r) => (r.ok ? r.data : null), () => null) : null;
      return characterDiff(res.data, params.stage, params.kind, (id) => nodeFor(tree, id, spec?.classId, spec?.ascendClassId) ?? null);
    },
  });
  // Items, gems and tree of the pasted character, drawn by the Build do guia panels.
  private readonly mineData = resource({
    params: () => (this.active() ? { pastedAt: this.pastedAt() } : undefined),
    loader: () => bridge.character.stage().catch(() => null),
  });
  protected readonly mine = computed(() => (this.mineData.hasValue() ? this.mineData.value() : null));
  protected readonly mineLoading = computed(() => this.mineData.isLoading() && !this.mine());
  protected readonly mineGems = computed(() => !!this.mine()?.groups.some((g) => g.gems.length));
  protected readonly mineTree = computed(() => (this.mine()?.tree?.nodes.length ? this.mine()!.tree : null));

  protected readonly diff = computed(() => (this.diffData.hasValue() ? this.diffData.value() : null));
  protected readonly diffLoading = computed(() => this.diffData.isLoading());
  protected readonly diffEmpty = computed(() => {
    const d = this.diff();
    return !!d && !d.missingSkills.length && !d.missingSupports.length && !d.missingNotables.length && !d.extraNotables.length && !d.missingSmall && !d.extraSmall;
  });

  // Comparison rows of the side column; each one opens its list on click.
  protected readonly rows = computed((): DiffRow[] => {
    const d = this.diff();
    if (!d) return [];
    const gems = d.missingSkills.length + d.missingSupports.reduce((n, s) => n + s.supports.length, 0);
    const skills = [...d.missingSkills, ...d.missingSupports.map((s) => s.skill)];
    const rows: DiffRow[] = [
      { id: 'gems', label: 'character.diff.gems', count: gems, bad: true, icon: 'gem', img: skills.map((s) => this.gems.icon(s)).find(Boolean), names: this.gemNames(skills) },
    ];
    if (d.hasTree) {
      rows.push(
        { id: 'notables', label: 'character.side.notables', count: d.missingNotables.length, bad: true, icon: 'star', names: d.missingNotables.join(', ') },
        { id: 'small', label: 'character.side.small', count: d.missingSmall, bad: false, icon: 'branch', names: '' },
        { id: 'extra', label: 'character.diff.treeExtra', count: d.extraNotables.length + d.extraSmall, bad: false, icon: 'minus', names: d.extraNotables.join(', ') },
      );
    }
    return rows;
  });

  constructor() {
    this.gems.load();
  }

  protected isOpen(id: DiffRowId): boolean {
    return this.opened().has(id);
  }

  protected toggle(id: DiffRowId): void {
    const next = new Set(this.opened());
    if (!next.delete(id)) next.add(id);
    this.opened.set(next);
  }

  protected togglePaste(): void {
    this.pasting.update((v) => !v);
  }

  protected async remove(): Promise<void> {
    this.confirmRemove.set(false);
    await this.pob.clearCharacter();
  }

  protected gemNames(names: readonly string[]): string {
    return names.map((n) => this.gems.name(n)).join(', ');
  }
}
