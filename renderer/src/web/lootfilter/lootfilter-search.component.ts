import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { LootfilterTier } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { LootfilterMoveComponent, MoveItem } from './lootfilter-move.component';
import { classIcon, lookOf, sizeClass } from './lootfilter-text';
import { BaseHit, LootfilterState } from './lootfilter.state';

@Component({
  selector: 'app-lootfilter-search',
  imports: [TPipe, IconComponent, LootfilterMoveComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rows">
      @for (h of state.shownHits(); track $index) {
        <div class="hit" [class.dim]="!h.tier.enabled || h.tier.visibility === 'Hide'">
          @if (state.icons.get(h.base); as pic) {
            <img [src]="pic" alt="" />
          } @else {
            <span class="glyph"><app-icon [name]="icon(h.tier)" [size]="15" /></span>
          }
          <b>{{ state.displayName(h.base) }}</b>
          <button type="button" class="where" (click)="state.revealTier(h.tier)">
            {{ state.tierLabel(h.tier.type, h.tier.tier) }}
            @if (!h.tier.enabled) {
              <small>{{ 'lf.off' | t }}</small>
            } @else if (h.tier.visibility === 'Hide') {
              <small>{{ 'lf.hiddenTag' | t }}</small>
            }
          </button>
          <span class="drop"><span [class]="'preview ' + size(h.tier)" [style]="look(h.tier)">{{ state.displayName(h.base) }}</span></span>
          @if (h.tier.editable) {
            <button type="button" class="btn small" (click)="move($event, h)" [disabled]="state.busy()">{{ 'lf.move' | t }}</button>
          } @else {
            <small [title]="'lf.locked' | t">{{ 'lf.lockedShort' | t }}</small>
          }
        </div>
      } @empty {
        <p class="muted none">{{ 'lf.searchEmpty' | t }}</p>
      }
    </div>
    @if (state.hitsCapped()) {
      <p class="muted none">{{ 'lf.searchCapped' | t: { n: state.shownHits().length } }}</p>
    }
    @if (moving(); as m) {
      <app-lootfilter-move [item]="m" (closed)="moving.set(null)" />
    }
  `,
  styleUrls: ['./shared.scss'],
  styles: `
    :host {
      display: block;
    }
    .hit {
      display: grid;
      grid-template-columns: 26px minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 19rem) 6rem;
      align-items: center;
      gap: var(--space-md);
      min-height: 2.75rem;
      @media (max-width: 1290px) {
        grid-template-columns: 26px minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 13rem) 5rem;
        .preview {
          font-size: var(--fs-xs);
        }
      }
      padding: 0 14px;
      font-size: var(--fs-sm);
      &.dim .drop,
      &.dim img {
        opacity: 0.45;
      }
    }
    img {
      width: 26px;
      height: 26px;
      object-fit: contain;
    }
    b {
      font-weight: 600;
    }
    small {
      color: var(--muted);
      font-size: var(--fs-xs);
    }
    .where {
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--text-2);
      font: inherit;
      text-align: left;
      cursor: pointer;
      &:hover {
        color: var(--copper-2);
        text-decoration: underline;
      }
    }
    .drop {
      display: flex;
      justify-content: flex-end;
      min-width: 0;
      .preview {
        display: block;
      }
    }
    .btn {
      justify-content: center;
    }
    .none {
      padding: var(--space-lg);
    }
  `,
})
export class LootfilterSearchComponent {
  protected readonly state = inject(LootfilterState);
  protected readonly moving = signal<MoveItem | null>(null);
  protected readonly look = (t: LootfilterTier) => lookOf(t.style);
  protected readonly size = (t: LootfilterTier) => sizeClass(t.style);
  protected readonly icon = (t: LootfilterTier) => classIcon(t.classes);

  protected move(event: Event, hit: BaseHit): void {
    this.moving.set({ base: hit.base, tier: hit.tier, opener: event.currentTarget as HTMLElement });
  }
}
