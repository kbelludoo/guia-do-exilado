// "The change you make here does not reach these drops": rules that come before the tier in some situations.
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { LootfilterIntent, LootfilterTier } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { pasteIntents } from './lootfilter-look';
import { situationOf, tierId } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

const NAMES_SHOWN = 4;

interface Row {
  id: string;
  text: string;
  other: LootfilterTier | null;
  // Changes that make the other rule sound (or look) like this tier; empty when it already does.
  sound: LootfilterIntent[];
  look: LootfilterIntent[];
}

@Component({
  selector: 'app-lootfilter-overrides',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="notice" role="note">
      <p class="head"><app-icon name="info" [size]="16" />{{ 'lf.ov.title' | t }}</p>
      @for (r of rows(); track r.id) {
        <div class="row">
          <span>{{ r.text }}</span>
          @if (r.other; as other) {
            <span class="acts">
              <button class="btn small ghost" (click)="state.revealTier(other)">{{ 'lf.ov.open' | t }}</button>
              <!-- A rule that hides the item: a look would not show, and a sound would play for something unseen. -->
              @if (other.editable && other.enabled && other.visibility !== 'Hide') {
                <button class="btn small ghost" (click)="state.setLook(r.sound)" [disabled]="state.busy() || !r.sound.length" [title]="'lf.ov.allItems' | t">
                  <app-icon name="volume" [size]="14" /> {{ 'lf.ov.sound' | t }}
                </button>
                <button class="btn small ghost" (click)="state.setLook(r.look)" [disabled]="state.busy() || !r.look.length" [title]="'lf.ov.allItems' | t">
                  <app-icon name="palette" [size]="14" /> {{ 'lf.ov.look' | t }}
                </button>
              }
            </span>
          }
        </div>
      }
    </div>
  `,
  styles: `
    .notice {
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      padding: var(--space-sm) var(--space-md);
      border: 1px solid var(--line);
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.2);
      color: var(--text-2);
      font-size: var(--fs-sm);
    }
    .head {
      display: flex;
      align-items: center;
      gap: var(--space-xs);
      margin: 0;
      color: var(--warn);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-xs) var(--space-md);
    }
    .row > span:first-child {
      flex: 1 1 20rem;
    }
    .acts {
      display: inline-flex;
      flex-wrap: wrap;
      gap: var(--space-xs);
    }
  `,
})
export class LootfilterOverridesComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(LootfilterState);
  readonly tier = input.required<LootfilterTier>();

  protected readonly rows = computed<Row[]>(() => {
    const tier = this.tier();
    return (tier.overrides ?? []).map((o) => {
      const other = this.state.findTier(o.type, o.tier);
      const look = other ? pasteIntents(tier.style, other) : [];
      const when = o.when
        .map((w) => {
          const s = situationOf(w);
          return this.i18n.t(s.key, { n: s.n });
        })
        .join(this.i18n.t('lf.ov.and'));
      const text = this.i18n.t(o.visibility === 'Hide' ? 'lf.ov.lineHides' : 'lf.ov.line', {
        when: when.charAt(0).toUpperCase() + when.slice(1),
        rule: this.state.tierLabel(o.type, o.tier),
        items: this.names(o.bases),
      });
      return { id: tierId(o), text, other, look, sound: look.filter((i) => i.type === 'set-sound') };
    });
  });

  private names(bases: string[]): string {
    const shown = bases.slice(0, NAMES_SHOWN).map((b) => this.state.displayName(b)).join(', ');
    const more = bases.length - NAMES_SHOWN;
    return more > 0 ? `${shown} ${this.i18n.t('lf.ov.more', { n: more })}` : shown;
  }
}
