import { ChangeDetectionStrategy, Component, OnDestroy, input, output, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { holdDrag, startsDrag } from './hold-drag';

// Top of the overlays with a picture: the picture, the title and the buttons; the whole block drags the window.
@Component({
  selector: 'app-overlay-hero',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.dragging]': 'dragging()', '[class.round]': 'round()', '(mousedown)': 'down($event)' },
  template: `
    @if (picture()) {
      <span class="pic" [class.bare]="bare()"><img [src]="picture()" alt="" draggable="false" /></span>
    }
    <div class="tx"><ng-content /></div>
    <div class="btns">
      <button
        class="pin"
        [class.on]="pinned()"
        (click)="pinChange.emit(!pinned())"
        [title]="(pinned() ? 'ov.unpin' : 'ov.pin') | t"
        [attr.aria-label]="(pinned() ? 'ov.unpin' : 'ov.pin') | t"
        [attr.aria-pressed]="pinned()"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path d="M9.5 1.5l5 5-1.4 1.4-1-.3-2.6 2.6.3 2.2-1.2 1.2-2.7-2.7L2 14.2 1.8 14l3.3-3.4L2.4 7.9l1.2-1.2 2.2.3 2.6-2.6-.3-1z" fill="currentColor" />
        </svg>
      </button>
      <button class="x" (click)="closed.emit()" [title]="'widget.close' | t" [attr.aria-label]="'widget.close' | t">×</button>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      align-items: flex-start;
      gap: 14px;
      cursor: grab;
      user-select: none;
    }
    :host(.dragging) {
      cursor: grabbing;
    }
    .pic {
      flex: none;
      width: var(--hero, 72px);
      height: var(--hero, 72px);
      border-radius: 12px;
      overflow: hidden;
      box-shadow:
        0 0 0 1px #8a6340,
        0 0 0 2.5px #000,
        0 0 26px rgba(var(--glow, 201, 120, 55), 0.34);
    }
    :host(.round) .pic {
      border-radius: 50%;
    }
    .pic.bare {
      overflow: visible;
      box-shadow: none;
    }
    img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .tx {
      flex: 1;
      min-width: 0;
    }
    .btns {
      flex: none;
      display: flex;
      margin: -3px -6px 0 0;
    }
    button {
      display: grid;
      place-items: center;
      width: 24px;
      height: 24px;
      padding: 0;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: #a99c8a;
      font-size: 19px;
      line-height: 1;
      cursor: pointer;
    }
    button:hover {
      background: rgba(255, 255, 255, 0.07);
      color: #fff;
    }
    .pin.on {
      background: rgba(201, 138, 82, 0.24);
      color: #ffcf9a;
    }
  `,
})
export class OverlayHeroComponent implements OnDestroy {
  readonly picture = input('');
  readonly round = input(false);
  // Art with its own outline (an item): no frame around it.
  readonly bare = input(false);
  readonly pinned = input(false);

  readonly pinChange = output<boolean>();
  readonly closed = output<void>();
  readonly dragStart = output<void>();
  readonly dragEnd = output<void>();

  protected readonly dragging = signal(false);
  private stopListening: (() => void) | null = null;

  protected down(e: MouseEvent): void {
    if (!startsDrag(e)) return;
    e.preventDefault();
    this.stopListening?.();
    this.stopListening = holdDrag(() => {
      this.stopListening = null;
      this.dragging.set(false);
      this.dragEnd.emit();
    });
    this.dragging.set(true);
    this.dragStart.emit();
  }

  ngOnDestroy(): void {
    this.stopListening?.();
    // Closed mid-drag: the window must still hear that the drag ended.
    if (this.dragging()) this.dragEnd.emit();
  }
}
