import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, linkedSignal, signal } from '@angular/core';
import { bridge, type TradeRequest, type TradeRequestAction, type TradeRequestsCard } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { DataService } from '../background/data.service';
import { IconsService } from '../background/icons.service';
import { amountText } from '../live-search/live-view';
import { I18n, TPipe } from '../i18n/i18n';
import { FollowArtService } from '../builds/follow/follow-art.service';
import { ClickGuard } from '../ui/click-guard';
import { IconComponent } from '../ui/icon.component';
import { OverlayHeroComponent } from '../ui/overlay-hero.component';
import { playDing } from '../live-search/live-view';
import { GameTextService } from '../price-check/game-text.service';
import { ItemBoxComponent } from '../price-check/trade/item-box.component';
import type { TipItem } from '../price-check/trade/price-tip';
import { ageLabel, bulkName, byPortuguese, currencyIcon, englishBase, openRow, splitTitle } from './requests-view';
import { requestTip, type RequestItemState } from './requests-tip';
import { DEMO_TIP_EVENT } from './requests-demo';

const NOTE_MS = 2500;
const DING_VOLUME = 0.6;
// Moving across the rows must not open (or read) every item on the way.
const HOVER_MS = 300;
const OPEN_MS = 100;
const ACTIONS: readonly { id: TradeRequestAction; icon: string }[] = [
  { id: 'invite', icon: 'userPlus' },
  { id: 'wait', icon: 'clock' },
  { id: 'trade', icon: 'swap' },
  { id: 'thanks', icon: 'heart' },
  { id: 'kick', icon: 'userMinus' },
  { id: 'sold', icon: 'check' },
];

// The card over the game: every request, with the buttons on one of them. It never takes focus; each button sends one chat line.
// Browser test: #/trade-requests-card?demo=1.
@Component({
  selector: 'app-requests-card',
  imports: [TPipe, IconComponent, OverlayHeroComponent, ItemBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './requests-card.component.html',
  styleUrl: './requests-card.component.scss',
})
export class RequestsCardComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private cfg = inject(ConfigService);
  private icons = inject(IconsService);
  private art = inject(FollowArtService);
  private data = inject(DataService);
  private i18n = inject(I18n);
  private game = inject(GameTextService);

  protected readonly actions = ACTIONS;
  protected readonly pinned = linkedSignal(() => this.cfg.config().tradeRequests?.pinned === true);
  protected readonly card = signal<TradeRequestsCard | null>(null);
  protected readonly rows = computed(() => (this.card()?.requests ?? []).map((r) => ({ r, ...this.look(r) })));
  // A Portuguese whisper brings the names in Portuguese; the pictures are listed in English.
  private readonly pt = computed(() => ({ uniques: byPortuguese(this.data.namesPt().uniques), bases: byPortuguese(this.data.namesPt().bases) }));
  private readonly over = signal('');
  private readonly used = signal('');
  protected readonly open = computed(() => openRow(this.rows().map((x) => x.r.id), this.over(), this.used()));
  protected readonly hint = signal<TradeRequestAction>('invite');
  protected readonly now = signal(Date.now());
  protected readonly busy = signal('');
  protected readonly note = signal<{ id: string; text: string } | null>(null);
  // Browser preview only: the item box drawn inside the page.
  protected readonly demoTip = signal<{ tip: TipItem; top: number } | null>(null);

  private readonly off: (() => void)[] = [];
  private readonly timer = setInterval(() => this.now.set(Date.now()), 15_000);
  private noteTimer: ReturnType<typeof setTimeout> | null = null;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private ro: ResizeObserver | null = null;
  private readonly clicks = new ClickGuard();
  private hovered: { id: string; el: HTMLElement } | null = null;
  // One read per request: kept until the request leaves the card.
  private readonly items = new Map<string, RequestItemState>();

  constructor() {
    document.body.classList.add('hud-mode');
    void this.icons.load();
    this.art.load();
    this.off.push(
      bridge.treq.onCard((c) => {
        this.now.set(Date.now());
        const ids = new Set(c.requests.map((r) => r.id));
        for (const id of [...this.items.keys()]) if (!ids.has(id)) this.items.delete(id);
        if (c.requests.some((r, i) => r.id !== this.card()?.requests[i]?.id)) this.clicks.slide();
        // A row that leaves under the cursor gets no mouseleave: close its box here.
        if (this.hovered && !ids.has(this.hovered.id)) this.leave();
        this.card.set(c);
        if (c.ding && c.sound) playDing(DING_VOLUME);
      }),
    );
    const onDemoTip = (e: Event) => {
      const d = (e as CustomEvent<{ item: TipItem | null; rowTop: number }>).detail;
      this.demoTip.set(d.item ? { tip: d.item, top: d.rowTop } : null);
    };
    window.addEventListener(DEMO_TIP_EVENT, onDemoTip);
    this.off.push(() => window.removeEventListener(DEMO_TIP_EVENT, onDemoTip));
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector('.treq-card');
      const r = (el ?? this.host.nativeElement).getBoundingClientRect();
      bridge.treq.size(Math.ceil(r.width) + 8, Math.ceil(r.height) + 8);
    });
    this.ro.observe(this.host.nativeElement);
  }

  ngOnDestroy(): void {
    bridge.treq.tip(null, 0);
    this.off.forEach((f) => f());
    this.clicks.stop();
    clearInterval(this.timer);
    if (this.noteTimer) clearTimeout(this.noteTimer);
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    if (this.openTimer) clearTimeout(this.openTimer);
    this.ro?.disconnect();
  }

  private look(r: TradeRequest): { name: string; art: string; kind: string } {
    const [name, base] = splitTitle(r.item);
    if (r.kind === 'bulk') return { name: r.item, art: currencyIcon(bulkName(r.item), (n) => this.icons.get(n)), kind: 'cur' };
    const pt = r.lang === 'pt';
    const en = (pt && this.pt().uniques.get(name.toLowerCase())) || name;
    const kind = this.art.isUnique(en) ? 'unique' : base ? 'rare' : '';
    return { name, art: this.art.itemIcon({ name: en, base: pt ? englishBase(base ?? name, this.pt().bases) : (base ?? name) }), kind };
  }

  protected icon(r: TradeRequest): string {
    return r.price ? currencyIcon(r.price.currency, (n) => this.icons.get(n)) : '';
  }

  protected amount(n: number): string {
    return amountText(n, this.i18n.locale());
  }

  protected age(r: TradeRequest): string {
    const a = ageLabel(r.at, this.now());
    return this.i18n.t(a.key, { n: a.n });
  }

  protected enter(r: TradeRequest, ev: MouseEvent): void {
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    if (this.openTimer) clearTimeout(this.openTimer);
    this.hovered = { id: r.id, el: ev.currentTarget as HTMLElement };
    this.openTimer = setTimeout(() => {
      if (this.open() !== r.id) {
        this.hint.set('invite');
        this.clicks.slide();
      }
      this.over.set(r.id);
    }, OPEN_MS);
    this.hoverTimer = setTimeout(() => {
      this.hoverTimer = null;
      if (this.hovered?.id === r.id) this.openItem(r);
    }, HOVER_MS);
  }

  protected leave(): void {
    if (this.hoverTimer) clearTimeout(this.hoverTimer);
    this.hoverTimer = null;
    if (this.openTimer) clearTimeout(this.openTimer);
    this.hovered = null;
    bridge.treq.tip(null, 0);
  }

  protected leaveCard(): void {
    this.over.set('');
    this.hint.set('invite');
  }

  // The first stop on a request reads its listing; later ones reuse it. A missing account is asked again next time.
  private openItem(r: TradeRequest): void {
    const known = this.items.get(r.id);
    if (r.kind === 'item' && (!known || (known.kind === 'error' && known.error === 'account'))) {
      this.items.set(r.id, { kind: 'loading' });
      void bridge.treq
        .item(r.id)
        .catch((): { ok: boolean; item?: unknown; error?: string } => ({ ok: false, error: 'failed' }))
        .then((res) => {
          if (!this.items.has(r.id)) return;
          this.items.set(r.id, res.ok && res.item ? { kind: 'item', item: res.item } : { kind: 'error', error: res.error ?? 'failed' });
          if (this.hovered?.id === r.id) this.sendTip(r);
        });
    }
    this.sendTip(r);
  }

  private sendTip(r: TradeRequest): void {
    if (!this.hovered) return;
    const state = this.items.get(r.id) ?? { kind: 'error', error: '' };
    const where = r.left !== null && r.top !== null ? this.i18n.t('treq.where', { tab: r.tab, left: r.left, top: r.top }) : '';
    bridge.treq.tip(requestTip(r, state, { where, status: this.statusText(r, state) }, this.game), this.hovered.el.getBoundingClientRect().top);
  }

  private statusText(r: TradeRequest, state: RequestItemState): string {
    if (!r.checked) return this.i18n.t('treq.unchecked');
    if (r.kind !== 'item') return r.priceText ? `${this.i18n.t('treq.offer')} ${r.priceText}` : '';
    if (state.kind === 'loading') return this.i18n.t('treq.tip.loading');
    if (state.kind === 'error') return this.i18n.t(state.error === 'account' ? 'treq.tip.account' : 'treq.tip.missing');
    return '';
  }

  protected async act(r: TradeRequest, action: TradeRequestAction, ev: MouseEvent): Promise<void> {
    if (this.busy() || !this.clicks.meant(ev)) return;
    this.busy.set(r.id);
    try {
      const res = await bridge.treq.act(r.id, action);
      if (res.ok) this.used.set(r.id);
      if (!res.ok && res.error !== 'busy') this.flash(r.id, this.i18n.t(res.error === 'no-game' ? 'treq.err.noGame' : 'treq.err.failed'));
    } finally {
      this.busy.set('');
    }
  }

  private flash(id: string, text: string): void {
    this.note.set({ id, text });
    if (this.noteTimer) clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.note.set(null), NOTE_MS);
  }

  protected setPinned(on: boolean): void {
    this.pinned.set(on);
    bridge.treq.pin(on);
  }

  protected close(): void {
    this.leave();
    bridge.treq.close();
  }

  protected dragStart(): void {
    this.leave();
    bridge.treq.dragStart();
  }

  protected dragEnd(): void {
    bridge.treq.dragEnd();
  }
}
