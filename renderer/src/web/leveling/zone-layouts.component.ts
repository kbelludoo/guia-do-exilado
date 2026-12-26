import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import type { LayoutArea } from '../background/models';
import { DataService } from '../background/data.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { OverlayHeroComponent } from '../ui/overlay-hero.component';
import { normalizeAreaId } from './zone-layouts';
import { ZoneLayoutsViewComponent } from './zone-layouts-view.component';

// Nothing is read from the screen.
@Component({
  selector: 'app-zone-layouts',
  imports: [TPipe, IconComponent, OverlayHeroComponent, ZoneLayoutsViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './zone-layouts.component.html',
  styleUrl: './zone-layouts.component.scss',
})
export class ZoneLayoutsComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private data = inject(DataService);
  private cfg = inject(ConfigService);

  // Changes right away on click, then follows the saved value.
  protected readonly pinned = linkedSignal(() => this.cfg.config().layouts?.pinned === true);
  protected readonly area = signal<LayoutArea | null>(null);
  protected readonly view = viewChild(ZoneLayoutsViewComponent);

  protected readonly areaId = computed(() => normalizeAreaId(this.area()?.areaId));
  protected readonly areaName = computed(() => (this.areaId() && this.data.loaded() ? this.data.areaName(this.areaId()) : ''));
  protected readonly canGoBack = computed(() => (this.view()?.path().length ?? 0) > 0);

  private subs: (() => void)[] = [];
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.data.load().catch(() => undefined);
    const take = (a: LayoutArea | null) => this.area.set(a && a.areaId ? a : null);
    this.subs.push(bridge.layouts.onShow(take), bridge.layouts.onArea(take));
  }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement as HTMLElement;
    this.ro = new ResizeObserver(() => {
      const card = el.querySelector('.zl') as HTMLElement | null;
      if (!card) return;
      const r = card.getBoundingClientRect();
      bridge.layouts.size(Math.ceil(r.width) + 8, Math.ceil(r.height) + 8);
    });
    this.ro.observe(el);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
  }

  protected back(): void {
    this.view()?.back();
  }

  protected close(): void {
    bridge.layouts.close();
  }

  protected setPinned(on: boolean): void {
    this.pinned.set(on);
    bridge.layouts.pin(on);
  }

  protected dragStart(): void {
    bridge.layouts.dragStart();
  }

  protected dragEnd(): void {
    bridge.layouts.dragEnd();
  }
}
