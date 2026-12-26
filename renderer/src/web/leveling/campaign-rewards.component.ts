import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { CampaignBonus, DataService } from '../background/data.service';
import type { HudQuestItem } from '../background/models';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { GuideTextComponent } from '../ui/guide-text.component';
import { GuideEngine } from './guide-engine.service';
import { RewardsService, type RewardStatus } from './rewards.service';
import { KIND_WORDS, rewardMatcher, type RewardKind } from './reward-search';

const KIND_ICON: Record<RewardKind, string> = { passive: 'branch', spirit: 'spark', resist: 'shield', life: 'heart', mana: 'drop', choice: 'target', other: 'gift' };

interface Row {
  key: number;
  b: CampaignBonus;
  kind: RewardKind;
  stepId: string;
  pos: number;
  behind: boolean;
  now: boolean;
  items: HudQuestItem[];
}

const kindOf = (b: CampaignBonus): RewardKind => (b.cat !== 'vitals' ? b.cat : /mana/i.test(b.title) ? 'mana' : 'life');

// Nothing is marked by hand: it follows the current step.
@Component({
  selector: 'app-campaign-rewards',
  imports: [TPipe, IconComponent, GuideTextComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './campaign-rewards.component.html',
  styleUrl: './campaign-rewards.component.scss',
})
export class CampaignRewardsComponent {
  private data = inject(DataService);
  private guide = inject(GuideEngine);
  protected i18n = inject(I18n);
  protected ui = inject(RewardsService).list;

  readonly goTo = output<string>();

  protected readonly kindIcon = KIND_ICON;
  protected readonly actFilters = computed(() => [0, ...[...new Set(this.data.bonuses().map((b) => b.act))].sort((a, b) => a - b)]);
  protected readonly statusFilters: { id: RewardStatus; icon: string }[] = [
    { id: 'all', icon: 'gift' },
    { id: 'behind', icon: 'undo' },
    { id: 'ahead', icon: 'steps' },
  ];
  private rewards = inject(RewardsService);

  private readonly rows = computed<Row[]>(() => {
    const all = this.data.allSteps();
    const cur = this.guide.current();
    const curPos = cur ? all.findIndex((s) => s.id === cur.id) : -1;
    const finished = this.guide.finished();
    return this.data
      .bonuses()
      .map((b, key) => {
        const { stepId, doneId } = this.rewards.stepsOfBonus(b);
        const pos = all.findIndex((s) => s.id === stepId);
        const donePos = all.findIndex((s) => s.id === doneId);
        const behind = donePos >= 0 && (donePos < curPos || finished);
        return { key, b, kind: kindOf(b), stepId, pos, behind, now: !behind && stepId === cur?.id, items: this.rewards.questItems(b) };
      })
      .sort((a, b) => a.pos - b.pos || a.key - b.key);
  });

  protected readonly totals = computed(() => {
    const rows = this.rows();
    const got = rows.filter((r) => r.behind).length;
    const sum = (kind: RewardKind) => {
      const of = rows.filter((r) => r.kind === kind);
      const value = (list: Row[]) => list.reduce((n, r) => n + (r.b.value ?? 0), 0);
      return { got: value(of.filter((r) => r.behind)), total: value(of) };
    };
    return { got, total: rows.length, pct: rows.length ? Math.round((got / rows.length) * 100) : 0, passive: sum('passive'), spirit: sum('spirit') };
  });

  // The counter is always of the whole act.
  protected readonly groups = computed(() => {
    const rows = this.rows();
    const act = this.ui.act();
    const status = this.ui.status();
    const query = this.ui.query().trim();
    const match = query ? rewardMatcher(query) : null;
    const shown = rows.filter((r) => {
      if (act && r.b.act !== act) return false;
      if (status !== 'all' && r.behind !== (status === 'behind')) return false;
      return !match || match(r.b.act, this.searchTexts(r));
    });
    return [...new Set(shown.map((r) => r.b.act))].map((a) => {
      const whole = rows.filter((r) => r.b.act === a);
      return { act: a, rows: shown.filter((r) => r.b.act === a), got: whole.filter((r) => r.behind).length, total: whole.length };
    });
  });

  private searchTexts({ b, kind }: Row): (string | undefined)[] {
    const area = this.data.area(b.area)?.name;
    return [KIND_WORDS[kind], b.written, b.title, b.where, this.place(b), area, this.data.areaName(b.area), b.how, ...(b.options ?? []), b.warn];
  }

  protected place(b: CampaignBonus): string {
    return this.data.localize(b.where);
  }

  protected actName(act: number): string {
    if (act === 0) return this.i18n.t('camp.r.allActs');
    return this.i18n.actLabel(act);
  }

  // While searching, closed acts show anyway so results are not hidden.
  protected readonly searching = computed(() => !!this.ui.query().trim());

  protected isShown(act: number): boolean {
    return this.searching() || !this.ui.closed().has(act);
  }

  protected toggleAct(act: number): void {
    this.ui.closed.update((s) => toggled(s, act));
  }

  protected toggleRow(key: number): void {
    this.ui.open.update((s) => toggled(s, key));
  }
}

function toggled(set: ReadonlySet<number>, value: number): ReadonlySet<number> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}
