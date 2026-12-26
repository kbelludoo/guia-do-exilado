import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { LootfilterIntent, LootfilterTier } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { VOLUMES, describeIntent, lookOf } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

interface Chip {
  name: string;
  look: Record<string, string>;
}

interface ChangeRow {
  index: number;
  picture: string;
  icon: string;
  title: string;
  place: string;
  text: string;
  from: Chip | null;
  to: Chip | null;
  reason: string;
}

const iconOf = (i: LootfilterIntent): string => {
  switch (i.type) {
    case 'set-visibility':
      return i.visibility === 'Hide' ? 'eyeOff' : 'eye';
    case 'set-sound':
      return 'bell';
    case 'set-action':
      return 'palette';
    case 'set-enabled':
    case 'set-threshold':
      return 'sliders';
    default:
      return 'bag';
  }
};

@Component({
  selector: 'app-lootfilter-changes',
  imports: [BusyDirective, TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows().length && state.status()?.pending) {
      <p class="hint"><app-icon name="info" [size]="16" /> {{ 'lf.pendingHint' | t }}</p>
    }
    <section class="card">
      <div class="rows">
        @for (c of rows(); track c.index) {
          <div class="chg">
            @if (c.picture) {
              <img [src]="c.picture" alt="" />
            } @else {
              <span class="glyph"><app-icon [name]="c.icon" [size]="16" /></span>
            }
            <span class="what">
              <b>{{ c.title }}</b>
              <small>{{ c.place }}</small>
              @if (c.reason) {
                <small class="why">{{ 'lf.why.' + c.reason | t }}</small>
              }
            </span>
            <span class="how">
              @if (c.text) {
                <span>{{ c.text }}</span>
              }
              @if (c.from; as f) {
                <span class="preview fs-sm" [style]="f.look">{{ f.name }}</span>
              }
              @if (c.from && c.to) {
                <app-icon name="arrowRight" [size]="15" />
              }
              @if (c.to; as to) {
                <span class="preview fs-sm" [style]="to.look">{{ to.name }}</span>
              }
            </span>
            <button type="button" class="btn small" (click)="state.undo(c.index)" [disabled]="state.busy()" [appBusy]="state.busy()"><app-icon name="undo" [size]="14" /> {{ 'lf.undo' | t }}</button>
          </div>
        } @empty {
          <p class="muted none">{{ 'lf.noChanges' | t }}</p>
        }
      </div>
    </section>
    @if (rows().length) {
      <button type="button" class="btn small danger all" (click)="state.resetAll()" [disabled]="state.busy()" [appBusy]="state.busy()"><app-icon name="undo" [size]="14" /> {{ 'lf.resetAll' | t }}</button>
    }
  `,
  styleUrls: ['./shared.scss'],
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--space-md);
    }
    .hint {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      margin: 0;
      color: var(--copper-2);
    }
    .card {
      margin: 0;
      padding: 0;
      overflow: hidden;
    }
    .chg {
      display: flex;
      align-items: center;
      gap: var(--space-md);
      min-height: 3.4rem;
      padding: 8px 16px;
      font-size: var(--fs-sm);
    }
    img,
    .glyph {
      flex: none;
      width: 28px;
      height: 28px;
      object-fit: contain;
    }
    .what {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
      line-height: 1.35;
    }
    b {
      font-weight: 600;
    }
    small {
      color: var(--muted);
      font-size: var(--fs-xs);
      &.why {
        color: var(--warn);
      }
    }
    .how {
      display: flex;
      align-items: center;
      gap: 9px;
      color: var(--text-2);
      app-icon {
        color: var(--copper);
      }
    }
    .none {
      padding: var(--space-lg);
    }
    .all {
      align-self: flex-end;
    }
  `,
})
export class LootfilterChangesComponent {
  private i18n = inject(I18n);
  protected readonly state = inject(LootfilterState);

  protected readonly rows = computed<ChangeRow[]>(() => {
    const unresolved = this.state.unresolved();
    return (this.state.view()?.intents ?? []).map((i, index) => {
      const tier = this.state.findTier(i.target.type, i.target.tier);
      const base = 'base' in i ? i.base : '';
      const name = tier ? this.state.fullNameOf(tier) : i.target.tier;
      const words = describeIntent(i);
      const here = this.chip(tier, i.target.tier);
      return {
        index,
        picture: base ? this.state.icons.get(base) : '',
        icon: iconOf(i),
        title: base ? this.state.displayName(base) : name,
        place: this.state.placeLabel(i.target.type),
        text: this.i18n.t(words.key, 'vol' in words.params ? { ...words.params, vol: this.volume(words.params['vol']) } : words.params),
        from: i.type === 'move-base' ? this.chip(this.state.findTier(i.target.type, i.from), i.from) : null,
        to: base ? here : null,
        reason: unresolved.get(index) ?? '',
      };
    });
  });

  // The same words as the volume buttons.
  private volume(value: string): string {
    return (VOLUMES as readonly number[]).includes(+value) ? this.i18n.t('lf.snd.vol' + value).toLowerCase() : value;
  }

  private chip(tier: LootfilterTier | null, name: string): Chip {
    return tier ? { name: this.state.fullNameOf(tier), look: lookOf(tier.style) } : { name, look: lookOf({}) };
  }
}
