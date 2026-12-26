import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { totalsOf } from './temple-engine';
import { TempleNames } from './temple-names.service';
import type { Board, StatId } from './temple-types';

@Component({
  selector: 'app-temple-bonuses',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (r of rows(); track r.id) {
      <div>
        <span>{{ names.stat(r.id) }}</span>
        @if (r.diff) {
          <em [class.down]="r.diff < 0">{{ r.diff > 0 ? '+' : '' }}{{ r.diff }}</em>
        }
        <b>+{{ r.value.toLocaleString(i18n.locale()) }}%</b>
      </div>
    } @empty {
      <p>{{ 'temple.bonuses.none' | t }}</p>
    }
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr));
      gap: 4px 20px;
      font-size: var(--fs-sm);
    }
    div {
      display: flex;
      align-items: baseline;
      gap: 8px;
      padding: 2px 0;
      border-bottom: 1px solid rgba(255, 220, 180, 0.06);
    }
    span {
      flex: 1;
      color: var(--text-2);
    }
    b {
      color: #ffd9ae;
      font-variant-numeric: tabular-nums;
    }
    em {
      color: var(--ok);
      font-size: var(--fs-xs);
      font-style: normal;
      &.down {
        color: #ff9d8f;
      }
    }
    p {
      margin: 0;
      color: var(--muted);
      font-size: var(--fs-xs);
    }
  `,
})
export class TempleBonusesComponent {
  protected readonly names = inject(TempleNames);
  protected readonly i18n = inject(I18n);
  readonly board = input.required<Board>();
  readonly before = input<Board | null>(null);
  readonly tier4 = input(true);

  protected readonly rows = computed(() => {
    const now = totalsOf(this.board(), this.tier4());
    const before = this.before();
    const old = before ? totalsOf(before, this.tier4()) : null;
    return ([...new Set([...Object.keys(now), ...Object.keys(old ?? {})])] as StatId[])
      .map((id) => ({ id, value: now[id] ?? 0, diff: old ? (now[id] ?? 0) - (old[id] ?? 0) : 0 }))
      .filter((r) => r.value || r.diff)
      .sort((a, b) => b.value - a.value);
  });
}
