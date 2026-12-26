import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ChannelService } from '../background/channel.service';
import { PARTNERS } from '../background/partners';
import { TPipe } from '../i18n/i18n';
import { MotionService } from './motion.service';

const ROTATE_MS = 5000;
const ROLL_MS = 450;

// Quiet on purpose: the creator's own links sit right next to it and stand out more.
// The names roll up like a ticker; the first one is repeated at the end so the loop never jumps back.
@Component({
  selector: 'app-partner-badge',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (current(); as p) {
      <button class="pb" (click)="open()" [title]="'community.visitTip' | t: { name: p.name }">
        <span class="pb-label">{{ 'community.partner' | t }}</span>
        <span class="pb-window">
          <span class="pb-roll" [class.moving]="moving()" [style.transform]="offset()">
            @for (n of reel; track $index) {
              <span class="pb-name" [attr.aria-hidden]="$index !== pos()">{{ n.name }}</span>
            }
          </span>
        </span>
      </button>
    }
  `,
  styles: `
    :host {
      display: block;
      margin-left: auto;
    }
    .pb {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      height: 28px;
      padding: 0 14px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-body);
      font-size: var(--fs-sm);
      white-space: nowrap;
      cursor: pointer;
      &:hover {
        color: var(--text-2);
        .pb-name {
          color: var(--copper-2);
        }
      }
    }
    .pb-window {
      display: inline-block;
      height: 1.3em;
      line-height: 1.3em;
      overflow: hidden;
    }
    .pb-roll {
      display: flex;
      flex-direction: column;
      &.moving {
        transition: transform 450ms ease-in-out;
      }
    }
    .pb-name {
      height: 1.3em;
      color: var(--title);
      font-weight: 600;
    }
    @media (prefers-reduced-motion: reduce) {
      .pb-roll.moving {
        transition: none;
      }
    }
  `,
})
export class PartnerBadgeComponent {
  private readonly ch = inject(ChannelService);
  private readonly motion = inject(MotionService);
  protected readonly reel = PARTNERS.length > 1 ? [...PARTNERS, PARTNERS[0]] : [...PARTNERS];
  protected readonly pos = signal(0);
  protected readonly moving = signal(false);
  protected readonly offset = computed(() => `translateY(${-this.pos() * 1.3}em)`);
  protected readonly current = computed(() => PARTNERS[this.pos() % Math.max(1, PARTNERS.length)] ?? null);

  constructor() {
    if (PARTNERS.length < 2) return;
    let snap: ReturnType<typeof setTimeout> | null = null;
    const timer = setInterval(() => {
      // Behind the game the name changes without rolling, so the window doesn't keep drawing.
      this.moving.set(this.motion.loops());
      this.pos.update((p) => p + 1);
      if (this.pos() < PARTNERS.length) return;
      // Landed on the repeated first name: go back to the real one without animating.
      snap = setTimeout(() => {
        this.moving.set(false);
        this.pos.set(0);
      }, ROLL_MS + 50);
    }, ROTATE_MS);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      if (snap) clearTimeout(snap);
    });
  }

  // The first link is the partner's Twitch, where the live is.
  protected open(): void {
    const url = this.current()?.links[0]?.url;
    if (url) this.ch.open(url);
  }
}
