import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, linkedSignal, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { bridge, type LiveCardState, type LiveListing, type LiveSearchInfo } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { ClickGuard } from '../ui/click-guard';
import { IconComponent } from '../ui/icon.component';
import { isTall } from '../ui/item-picture';
import { keyLabel } from '../ui/key-label';
import { OverlayHeroComponent } from '../ui/overlay-hero.component';
import { ProgressRingComponent } from '../ui/progress-ring.component';
import { GameTextService } from '../price-check/game-text.service';
import { amountText, clock, partLeft, playDing, statusKey } from './live-view';
import { liveTip } from './live-tip';

const NOTE_MS = 2500;
const RUN_MS = 60 * 60 * 1000;

// What decides where each line sits.
function layoutOf(s: LiveCardState | null): string {
  return s ? [s.panel, s.more > 0, ...s.rows.map((r) => r.key), '|', ...s.warnings.map((w) => w.id), '|', ...s.searches.map((x) => x.id)].join() : '';
}

// The card over the game. It never takes focus and nothing is read from the screen. Browser test: #/live-card?demo=1 (&panel=1).
@Component({
  selector: 'app-live-card',
  imports: [BusyDirective, NgTemplateOutlet, TPipe, IconComponent, OverlayHeroComponent, ProgressRingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './live-card.component.html',
  styleUrl: './live-card.component.scss',
})
export class LiveCardComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private cfg = inject(ConfigService);
  private game = inject(GameTextService);
  private i18n = inject(I18n);

  protected readonly pinned = linkedSignal(() => this.cfg.config().live?.pinned === true);
  protected readonly state = signal<LiveCardState | null>(null);
  protected readonly now = signal(Date.now());
  protected readonly busy = signal('');
  protected readonly note = signal<{ key: string; text: string } | null>(null);
  protected readonly key = computed(() => keyLabel(this.cfg.config().hotkeys.liveSearch));
  // The newest listing goes in the medal, the others in lines.
  protected readonly hero = computed(() => this.state()?.rows[0] ?? null);
  protected readonly others = computed(() => this.state()?.rows.slice(1) ?? []);
  protected readonly running = computed(() => this.state()?.searches.filter((x) => x.status !== 'paused').length ?? 0);
  protected readonly tall = signal('');
  protected readonly clock = clock;
  protected readonly amount = (n: number) => amountText(n, this.i18n.locale());
  protected readonly statusKey = statusKey;

  private readonly off: (() => void)[] = [];
  private readonly timer = setInterval(() => this.now.set(Date.now()), 1000);
  private noteTimer: ReturnType<typeof setTimeout> | null = null;
  private ro: ResizeObserver | null = null;
  private readonly clicks = new ClickGuard();
  private hovered = '';

  constructor() {
    document.body.classList.add('hud-mode');
    this.off.push(bridge.live.onCard((s) => this.receive(s)));
  }

  private receive(s: LiveCardState): void {
    if (layoutOf(s) !== layoutOf(this.state())) {
      this.clicks.slide();
      // Another item may be under the mouse now, with no mouseleave: its box must not show the old one.
      if (this.hovered) this.hover(null);
    }
    this.state.set(s);
    if (s.ding && s.sound) playDing(s.volume);
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => this.reportSize());
    this.ro.observe(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    bridge.live.tip(null, 0);
    this.off.forEach((f) => f());
    this.clicks.stop();
    clearInterval(this.timer);
    if (this.noteTimer) clearTimeout(this.noteTimer);
    this.ro?.disconnect();
  }

  private reportSize(): void {
    const r = this.host.nativeElement.getBoundingClientRect();
    bridge.live.size(Math.ceil(r.width) + 8, Math.ceil(r.height) + 8);
  }

  protected left(at: number): number {
    return Math.max(0, at - this.now());
  }

  // Nothing runs out on a listing that is only whispered.
  protected timeLeft(r: LiveListing): number {
    return r.canTravel ? partLeft(r.at, r.tokenExp, this.now()) : 1;
  }

  protected hourLeft(x: LiveSearchInfo): number {
    return x.status === 'paused' ? 0 : partLeft(x.expiresAt - RUN_MS, x.expiresAt, this.now());
  }

  protected shape(icon: string, ev: Event): void {
    if (isTall(ev)) this.tall.set(icon);
  }

  private flash(key: string, text: string): void {
    this.clicks.slide();
    this.note.set({ key, text });
    if (this.noteTimer) clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => {
      this.clicks.slide();
      this.note.set(null);
    }, NOTE_MS);
  }

  private async run(key: string, ev: MouseEvent, fn: () => Promise<{ ok: boolean; error?: string }>): Promise<void> {
    if (this.busy() || !this.clicks.meant(ev)) return;
    this.busy.set(key);
    try {
      const r = await fn();
      if (!r.ok) this.flash(key, r.error ?? '');
    } finally {
      this.busy.set('');
    }
  }

  protected travel(row: LiveListing, ev: MouseEvent): void {
    void this.run(row.key, ev, () => bridge.live.travel(row.key));
  }

  protected whisper(row: LiveListing, ev: MouseEvent): void {
    void this.run(row.key, ev, () => bridge.live.whisper(row.key));
  }

  protected renew(id: string, ev: MouseEvent): void {
    void this.run(id, ev, () => bridge.live.renew(id));
  }

  protected remove(id: string, ev: MouseEvent): void {
    void this.run(id, ev, () => bridge.live.remove(id));
  }

  protected dismiss(key: string): void {
    bridge.live.tip(null, 0);
    bridge.live.dismiss(key);
  }

  // The item box opens in its own window beside the card, so the card keeps its size.
  protected hover(row: LiveListing | null, ev?: Event): void {
    const tip = row ? liveTip(row, this.game) : null;
    this.hovered = tip && row ? row.key : '';
    const el = ev?.currentTarget as HTMLElement | undefined;
    bridge.live.tip(tip, tip ? (el?.getBoundingClientRect().top ?? 0) : 0);
  }

  protected openTab(): void {
    bridge.live.openTab();
  }

  protected setPinned(on: boolean): void {
    this.pinned.set(on);
    bridge.live.pin(on);
  }

  protected close(): void {
    bridge.live.close();
  }

  protected dragStart(): void {
    this.hover(null);
    bridge.live.dragStart();
  }

  protected dragEnd(): void {
    bridge.live.dragEnd();
  }
}
