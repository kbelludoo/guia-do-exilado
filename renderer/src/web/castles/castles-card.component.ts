import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, linkedSignal, signal } from '@angular/core';
import { bridge, type CastlesCardState } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { holdDrag, startsDrag } from '../ui/hold-drag';
import { CastlesEmblemComponent, CastlesMarkComponent } from './castles-art.component';
import { FACTIONS } from './castles-data';

const MAX_LISTED = 3;

// The castle war over the game, in one capsule. Browser test: #/castles-card?demo=1.
@Component({
  selector: 'app-castles-card',
  imports: [TPipe, CastlesEmblemComponent, CastlesMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './castles-card.component.html',
  styleUrl: './castles-card.component.scss',
})
export class CastlesCardComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private cfg = inject(ConfigService);

  protected readonly pinned = linkedSignal(() => this.cfg.config().castles?.pinned === true);
  protected readonly state = signal<CastlesCardState | null>(null);

  protected readonly counts = computed(() => {
    const s = this.state();
    return s ? FACTIONS.map((f) => ({ id: f.id, n: s.counts[f.id] ?? 0 })) : [];
  });
  // "48" or "48, 51…".
  protected readonly attacked = computed(() => {
    const all = this.state()?.mine.filter((m) => m.underAttack).map((m) => m.index) ?? [];
    return { one: all.length === 1, all: all.join(', '), list: all.slice(0, MAX_LISTED).join(', ') + (all.length > MAX_LISTED ? '…' : '') };
  });
  // On the whole capsule: with the mouse over it, the buttons cover the castle count.
  protected readonly tip = computed<{ key: string; n: number | string }>(() => {
    const s = this.state();
    const hit = this.attacked();
    if (!s?.account || s.status === 'no-war') return { key: 'castles.title', n: 0 };
    if (hit.all) return { key: hit.one ? 'castles.card.attacked' : 'castles.card.attackedN', n: hit.all };
    if (!s.mine.length) return { key: 'castles.mine.none', n: 0 };
    return { key: s.mine.every((m) => m.safe) ? 'castles.card.safe' : 'castles.side.mine', n: s.mine.length };
  });
  protected readonly dragging = signal(false);

  private readonly off: (() => void)[] = [];
  private ro: ResizeObserver | null = null;
  private stopListening: (() => void) | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.off.push(bridge.castles.onCard((s) => this.state.set(s)));
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => this.reportSize());
    this.ro.observe(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    this.off.forEach((f) => f());
    this.ro?.disconnect();
    this.stopListening?.();
    if (this.dragging()) bridge.castles.dragEnd();
  }

  private reportSize(): void {
    const r = this.host.nativeElement.getBoundingClientRect();
    bridge.castles.size(Math.ceil(r.width) + 8, Math.ceil(r.height) + 8);
  }

  protected openTab(): void {
    bridge.castles.openTab();
  }

  protected setPinned(on: boolean): void {
    this.pinned.set(on);
    bridge.castles.pin(on);
  }

  protected close(): void {
    bridge.castles.close();
  }

  protected down(e: MouseEvent): void {
    if (!startsDrag(e)) return;
    e.preventDefault();
    this.stopListening?.();
    this.stopListening = holdDrag(() => {
      this.stopListening = null;
      this.dragging.set(false);
      bridge.castles.dragEnd();
    });
    this.dragging.set(true);
    bridge.castles.dragStart();
  }
}
