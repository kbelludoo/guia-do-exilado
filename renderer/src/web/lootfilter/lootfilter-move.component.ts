// "Move to": every tier of the same list, drawn as it drops in the game.
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import type { LootfilterTier } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { lookOf, tierId } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

export interface MoveItem {
  base: string;
  tier: LootfilterTier;
  opener: HTMLElement;
}

// px
const GAP = 6;
const EDGE = 8;

@Component({
  selector: 'app-lootfilter-move',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    <div class="backdrop" (click)="close()" (contextmenu)="$event.preventDefault(); close()"></div>
    <div #menu class="menu" tabindex="-1" role="dialog" aria-modal="true" (keydown.tab)="cycle($event)" (keydown.shift.tab)="cycle($event)" [attr.aria-label]="'lf.moveMenu' | t: { base: name() }" [style.left.px]="pos().left" [style.top.px]="pos().top">
      <p>{{ 'lf.moveMenu' | t: { base: name() } }}</p>
      @if (choices().length > 1) {
        <div class="tiers">
          @for (d of choices(); track tierId(d)) {
            @let here = tierId(d) === tierId(item().tier);
            <button type="button" [class.here]="here" [class.dim]="d.visibility === 'Hide'" [style]="look(d)" [disabled]="here || state.busy()" [title]="here ? ('lf.here' | t) : d.visibility === 'Hide' ? ('lf.hiddenTag' | t) : ''" (click)="move(d)">
              {{ state.fullNameOf(d) }}
            </button>
          }
        </div>
      } @else {
        <p>{{ 'lf.noTargets' | t }}</p>
      }
      <button type="button" class="out" (click)="remove()" [disabled]="state.busy()" [title]="'lf.removeTip' | t"><app-icon name="trash" [size]="15" /> {{ 'lf.remove' | t }}</button>
    </div>
  `,
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 40;
    }
    .menu {
      position: fixed;
      z-index: 41;
      display: flex;
      flex-direction: column;
      gap: var(--space-sm);
      width: 19rem;
      max-height: min(30rem, calc(100vh - 16px));
      overflow-y: auto;
      padding: var(--space-md);
      border: 1px solid var(--copper-dim);
      border-radius: 12px;
      background: var(--panel);
      box-shadow: var(--shadow);
    }
    p {
      margin: 0;
      color: var(--muted);
      font-size: var(--fs-xs);
    }
    .tiers {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .tiers button {
      flex: 1 1 auto;
      min-width: 2rem;
      max-width: 100%;
      min-height: 1.9rem;
      padding: 2px 8px;
      border: 1px solid transparent;
      border-radius: 5px;
      font-family: var(--font-title);
      font-size: var(--fs-sm);
      font-weight: 600;
      cursor: pointer;
      &.dim {
        opacity: 0.6;
      }
      &:hover:not(:disabled),
      &:focus-visible {
        outline: 2px solid var(--copper-2);
        outline-offset: 1px;
      }
      &.here {
        outline: 2px solid var(--ember);
        outline-offset: 1px;
        cursor: default;
      }
    }
    .out {
      display: inline-flex;
      align-items: center;
      align-self: flex-start;
      gap: var(--space-sm);
      padding: 2px 0;
      border: 0;
      background: transparent;
      color: var(--text-2);
      font-family: var(--font-body);
      font-size: var(--fs-sm);
      cursor: pointer;
      &:hover:not(:disabled) {
        color: var(--danger);
      }
    }
  `,
})
export class LootfilterMoveComponent {
  protected readonly state = inject(LootfilterState);
  readonly item = input.required<MoveItem>();
  readonly closed = output<void>();
  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');
  protected readonly pos = signal({ left: -9999, top: 0 });
  protected readonly tierId = tierId;
  protected readonly look = (t: LootfilterTier) => lookOf(t.style);
  protected readonly name = computed(() => this.state.displayName(this.item().base));

  // The item's own tier too, so the order S A B C reads whole.
  protected readonly choices = computed(() => {
    const { tier, base } = this.item();
    return [tier, ...this.state.moveTargets(tier, base)].sort((a, b) => a.order - b.order);
  });

  constructor() {
    afterNextRender(() => {
      const from = this.item().opener.getBoundingClientRect();
      const own = this.menu().nativeElement.getBoundingClientRect();
      const below = from.bottom + GAP;
      const top = below + own.height + EDGE > window.innerHeight ? from.top - GAP - own.height : below;
      this.pos.set({
        left: Math.max(EDGE, Math.min(from.left, window.innerWidth - own.width - EDGE)),
        top: Math.max(EDGE, top),
      });
      this.menu().nativeElement.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    });
  }

  protected cycle(event: Event): void {
    const buttons = [...this.menu().nativeElement.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    const back = (event as KeyboardEvent).shiftKey;
    const at = document.activeElement;
    if (at !== buttons.at(back ? 0 : -1) && at !== this.menu().nativeElement) return;
    event.preventDefault();
    buttons.at(back ? -1 : 0)?.focus();
  }

  protected close(): void {
    this.closed.emit();
    this.item().opener.focus();
  }

  protected move(target: LootfilterTier): void {
    const { tier, base } = this.item();
    this.close();
    void this.state.moveBase(tier, base, tierId(target));
  }

  protected remove(): void {
    const { tier, base } = this.item();
    this.close();
    void this.state.removeBase(tier, base);
  }
}
