import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { ROOMY_FIT, TIGHT_FIT, chainRows, hyphenateToFit } from './gem-chain-rows';

export interface ChainGem {
  key: string;
  name: string;
  color: string;
  icon: string;
  support?: boolean;
  level?: number | null;
  // New at this stage, the gem being looked at, turned off in the build.
  isNew?: boolean;
  hit?: boolean;
  enabled?: boolean;
}

export interface ChainGroup<G extends ChainGem> {
  // First skill of the group; the rest hangs from it.
  head: G | null;
  rest: G[];
  searches: string[];
  split: boolean;
  tooLong: boolean;
}

// Up to here every gem gets the same roomy cell; past it the cells take the width of their names.
const ROOMY = 3;

@Component({
  selector: 'app-gem-chain',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './gem-chain.component.html',
  styleUrl: './gem-chain.component.scss',
  host: { '[class.tight]': 'tight()' },
})
export class GemChainComponent<G extends ChainGem> {
  readonly group = input.required<ChainGroup<G>>();
  readonly title = input('');
  readonly gemTip = input('');
  readonly groupTip = input('');

  readonly gem = output<G>();
  // Index of the search part.
  readonly find = output<number>();

  protected readonly rows = computed(() => {
    const { head, rest } = this.group();
    const rows = chainRows(rest);
    // The first row is the longest, and the look of the whole block follows it.
    const fit = (rows[0]?.length ?? 0) > ROOMY ? TIGHT_FIT : ROOMY_FIT;
    return rows.map((row) => {
      const names = hyphenateToFit(row.map((x) => x.name), head?.name, fit);
      return row.map((gem, i) => ({ gem, name: names[i] }));
    });
  });
  protected readonly tight = computed(() => (this.rows()[0]?.length ?? 0) > ROOMY);
}
