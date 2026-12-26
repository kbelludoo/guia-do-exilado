import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import type { WidgetCommand, WidgetKind, WidgetSnapshot } from '../background/models';

// The mouse crossing a capsule on its way elsewhere does not open it.
const OPEN_DELAY_MS = 120;
const DRAG_FROM_PX = 4;

@Directive({
  host: {
    '[class.right]': '!!snap()?.right',
    '[class.dragging]': 'dragging()',
    '[style.max-height.px]': 'snap()?.maxHeight',
    '(pointerdown)': 'dragStart($event)',
  },
})
export abstract class WidgetBase implements AfterViewInit, OnDestroy {
  protected abstract readonly kind: WidgetKind;
  protected readonly snap = signal<WidgetSnapshot | null>(null);
  protected readonly dragging = signal(false);
  protected readonly openId = signal('');
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private ro: ResizeObserver | null = null;
  private openTimer: ReturnType<typeof setTimeout> | undefined;
  private pressed: { x: number; y: number } | null = null;
  private subs: (() => void)[] = [];

  constructor() {
    document.body.classList.add('hud-mode');
    this.subs.push(bridge.widgets.onState((s) => this.snap.set(s)));
    bridge.widgets.ready();
  }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement;
    this.ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (el.childElementCount) bridge.widgets.size(this.kind, Math.ceil(r.width), Math.ceil(r.height));
    });
    this.ro.observe(el);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
    clearTimeout(this.openTimer);
    this.follow(false);
  }

  protected cmd(c: WidgetCommand): void {
    bridge.widgets.command(c);
  }

  protected enter(id: string, ev: MouseEvent): void {
    clearTimeout(this.openTimer);
    // A lost pointerup must not leave the capsule closed for good.
    if (!ev.buttons) this.dragging.set(false);
    if (this.dragging()) return;
    this.openTimer = setTimeout(() => this.openId.set(id), OPEN_DELAY_MS);
  }

  protected leave(): void {
    clearTimeout(this.openTimer);
    this.openId.set('');
  }

  protected dragStart(ev: PointerEvent): void {
    const t = ev.target as HTMLElement;
    const list = t.closest('.scroll');
    if (ev.button !== 0 || t === this.host.nativeElement || t.closest('button') || (list && list.scrollHeight > list.clientHeight)) return;
    // Screen px: on the right side the window itself moves when a capsule opens.
    this.pressed = { x: ev.screenX, y: ev.screenY };
    this.follow(true);
  }

  // On the window: the first move of a quick drag already lands outside the capsule.
  private follow(on: boolean): void {
    const act = on ? 'addEventListener' : 'removeEventListener';
    window[act]('pointermove', this.dragMove as EventListener);
    window[act]('pointerup', this.dragEnd as EventListener);
    window[act]('pointercancel', this.dragEnd as EventListener);
  }

  // A plain click neither closes nor moves the capsule.
  private readonly dragMove = (ev: PointerEvent): void => {
    if (!this.pressed) return;
    if (!ev.buttons) {
      this.pressed = null;
      this.follow(false);
      return;
    }
    if (Math.hypot(ev.screenX - this.pressed.x, ev.screenY - this.pressed.y) < DRAG_FROM_PX) return;
    this.pressed = null;
    // Only now: capturing on the press sends a mouseleave, and a plain click would close the capsule.
    this.host.nativeElement.setPointerCapture(ev.pointerId);
    this.leave();
    this.dragging.set(true);
    bridge.widgets.dragStart(this.kind);
  };

  private readonly dragEnd = (ev: PointerEvent): void => {
    this.pressed = null;
    this.follow(false);
    if (!this.dragging()) return;
    this.host.nativeElement.releasePointerCapture?.(ev.pointerId);
    this.dragging.set(false);
    bridge.widgets.dragEnd(this.kind);
  };
}
