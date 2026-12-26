import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import type { HudSnapshot } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { GuideTextComponent, RewardLineComponent } from '../ui/guide-text.component';
import { HudBarComponent, type HudCommand } from './hud-bar.component';
import { HudBonusComponent } from './hud-bonus.component';
import { HudMedalComponent } from './hud-medal.component';
import { hudTitleParts } from './hud-text';

// Click-through HUD: only the buttons and the medal (drag handle) capture the mouse. Stateless: shows the main window's snapshot.
@Component({
  selector: 'app-hud',
  imports: [TPipe, IconComponent, RewardLineComponent, GuideTextComponent, HudBarComponent, HudBonusComponent, HudMedalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './hud.component.html',
  styleUrl: './hud.component.scss',
})
export class HudComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private ro: ResizeObserver | null = null;
  private rectsRaf = 0;
  protected i18n = inject(I18n);
  protected readonly snap = signal<HudSnapshot | null>(null);
  protected readonly dragging = signal(false);
  private subs: (() => void)[] = [];

  constructor() {
    document.body.classList.add('hud-mode');
    this.subs.push(bridge.hud.onState((s) => this.snap.set(s)));
    bridge.hud.ready();
    effect(() => {
      this.snap();
      this.scheduleRects();
    });
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => this.scheduleRects());
    this.ro.observe(this.host.nativeElement);
  }

  // Tells the main process where the buttons are; the rest lets clicks through.
  private scheduleRects(): void {
    cancelAnimationFrame(this.rectsRaf);
    this.rectsRaf = requestAnimationFrame(() => {
      const els = (this.host.nativeElement as HTMLElement).querySelectorAll('app-hud-medal, .hclose, .chev, .route');
      const rects = Array.from(els).map((e) => {
        const r = e.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
      bridge.hud.setRects(rects);
    });
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
    cancelAnimationFrame(this.rectsRaf);
  }

  protected cmd(type: HudCommand): void {
    bridge.hud.command({ type });
  }

  protected dragStart(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    this.dragging.set(true);
    bridge.hud.dragStart();
  }

  protected dragEnd(ev: PointerEvent): void {
    if (!this.dragging()) return;
    (ev.currentTarget as HTMLElement).releasePointerCapture?.(ev.pointerId);
    this.dragging.set(false);
    bridge.hud.dragEnd();
  }

  protected readonly titleParts = hudTitleParts;
}
