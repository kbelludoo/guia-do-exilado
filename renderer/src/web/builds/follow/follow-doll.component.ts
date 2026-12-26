import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterRenderEffect, computed, effect, inject, input, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import type { FollowItem, FollowStage } from '../../../../../ipc/models';
import { NgTemplateOutlet } from '@angular/common';
import { bridge } from '../../background/bridge';
import { I18n, TPipe } from '../../i18n/i18n';
import { IconComponent } from '../../ui/icon.component';
import { FollowArtService } from './follow-art.service';
import { FollowItemTips, followRarity } from './follow-item-tip.service';
import { ItemBoxComponent } from '../../price-check/trade/item-box.component';
import { changedSlots, DOLL_AREA, FLASK_SLOTS, LEFT_SLOTS, RIGHT_SLOTS, fallbackIcon, labelOf, slotKind } from './follow-doll-layout';
import { openFollowItemTrade } from './follow-item-trade';
import { itemPriority, type ItemPriority } from './follow-item-priority';
import { FollowItemPriceService, followItemPriceKey, type FollowItemQuote } from './follow-item-price.service';

interface SlotView {
  slot: string;
  area: string;
  label: string;
  icon: string;
  fallback: string;
  item: FollowItem;
  rarity: string;
  // Game-language name, or "Rare item" and the like when the source gave none.
  name: string;
  isNew: boolean;
  charm: boolean;
  priority: ItemPriority;
  priceKey: string;
}

interface EmptySlot {
  slot: string;
  area: string;
  label: string;
  charm: boolean;
}

interface TipView {
  slot: string;
  left: number;
  top: number;
  // Slot box, to flip the tip to the other side or clamp it once its size is known.
  anchor: { left: number; right: number; top: number };
}

const TIP_GAP = 10;
const SCREEN_MARGIN = 8;

type DollSlot = { empty: false; view: SlotView } | ({ empty: true } & EmptySlot);

@Component({
  selector: 'app-follow-doll',
  imports: [TPipe, IconComponent, NgTemplateOutlet, ItemBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './follow-doll.component.html',
  styleUrls: ['./follow-box.scss', './follow-doll.component.scss'],
})
export class FollowDollComponent implements OnDestroy {
  private readonly art = inject(FollowArtService);
  private readonly tips = inject(FollowItemTips);
  private readonly i18n = inject(I18n);
  protected readonly prices = inject(FollowItemPriceService);
  private readonly tipEl = viewChild<ElementRef<HTMLElement>>('tipEl');
  readonly stage = input.required<FollowStage>();
  readonly prev = input<FollowStage | null>(null);
  readonly title = input('');
  // Stable key tied ONLY to the stage identity so art/i18n refreshes never re-trigger background effects.
  private readonly stageKey = computed(() => `${this.stage().id}:${this.stage().items.length}`);
  // Like the game: the item box shows while the mouse (or keyboard focus) is on the slot.
  // A stage without that slot drops it: the removed slot never gets its mouseleave.
  protected readonly tip = linkedSignal<FollowStage, TipView | null>({
    source: this.stage,
    computation: (stage, prev) => (prev?.value && stage.items.some((i) => i.slot === prev.value?.slot) ? prev.value : null),
  });
  protected readonly searchFail = signal(false);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  // Drawn by the same box as the price check eye.
  protected readonly tipItem = computed(() => {
    // Looked up in the current stage, so a stage change under the mouse never shows the old item.
    const slot = this.tip()?.slot;
    const view = slot ? this.views().find((v) => v.slot === slot) : null;
    return view ? this.tips.tip(view.item) : null;
  });

  private readonly views = computed<SlotView[]>(() => {
    const changed = changedSlots(this.prev(), this.stage());
    return this.stage().items.map((item) => {
      const kind = slotKind(item.slot);
      const isNew = changed.has(item.slot);
      return {
        slot: item.slot,
        area: DOLL_AREA[item.slot] ?? '',
        label: labelOf(kind),
        icon: this.art.itemIcon(item),
        fallback: fallbackIcon(item, kind),
        item,
        rarity: followRarity(item),
        name: this.tips.name(item),
        isNew,
        charm: kind === 'charm',
        priority: itemPriority(item, isNew),
        priceKey: followItemPriceKey(item),
      };
    });
  });

  // Every equipment slot keeps its place, like the game inventory; missing ones show empty.
  protected readonly doll = computed<DollSlot[]>(() => {
    const bySlot = new Map(this.views().map((v) => [v.slot, v]));
    return Object.entries(DOLL_AREA).map(([slot, area]): DollSlot => {
      const view = bySlot.get(slot);
      return view ? { empty: false, view } : { empty: true, slot, area, label: labelOf(slot), charm: false };
    });
  });

  // Flasks always show their two places; charms and anything else only when the build has them.
  protected readonly belt = computed<DollSlot[]>(() => {
    const rest = this.views().filter((v) => !v.area);
    const flasks = FLASK_SLOTS.map((slot): DollSlot => {
      const view = rest.find((v) => v.slot === slot);
      return view ? { empty: false, view } : { empty: true, slot, area: '', label: labelOf('flask'), charm: false };
    });
    const others = rest.filter((v) => !FLASK_SLOTS.includes(v.slot)).map((view): DollSlot => ({ empty: false, view }));
    return [...flasks, ...others];
  });

  // Each side in its own order; rank = place in the single list of a narrower panel (gear in the doll order, then flasks and charms).
  private readonly list = computed(() => {
    const order = Object.keys(DOLL_AREA);
    const at = (s: string) => (order.includes(s) ? order.indexOf(s) : order.length);
    const sorted = [...this.views()].sort((a, b) => at(a.slot) - at(b.slot));
    return sorted.map((view, rank) => ({ view, rank }));
  });
  private side(slots: readonly string[], others: boolean) {
    const pos = (s: string) => (slots.includes(s) ? slots.indexOf(s) : slots.length);
    return this.list()
      .filter((r) => slots.includes(r.view.slot) || (others && !LEFT_SLOTS.includes(r.view.slot)))
      .sort((a, b) => pos(a.view.slot) - pos(b.view.slot) || a.rank - b.rank);
  }
  protected readonly left = computed(() => this.side(LEFT_SLOTS, false));
  protected readonly right = computed(() => this.side(RIGHT_SLOTS, true));
  protected readonly newCount = computed(() => this.views().filter((v) => v.isNew).length);

  constructor() {
    this.art.load();
    // Safe background lookup: ONLY poe.ninja reference for uniques (ZERO GGG Trade API calls).
    effect(() => {
      const _key = this.stageKey();
      if (!bridge.isElectron || !_key) return;
      untracked(() => {
        const items = this.views();
        if (!items.length) return;
        void this.prices.quoteUniquesFromNinja(
          items.map((v) => ({ key: v.priceKey, item: v.item, tier: v.priority.tier })),
        );
      });
    });
    // Once the box is drawn its size is known: keep it beside the slot and inside the window.
    afterRenderEffect(() => {
      const t = this.tip();
      const el = this.tipEl()?.nativeElement;
      if (!t || !el) return;
      // Top layer: above every panel of the page, whatever their stacking.
      if (!el.matches(':popover-open')) el.showPopover();
      const { width, height } = el.getBoundingClientRect();
      const roomRight = window.innerWidth - t.anchor.right - TIP_GAP - SCREEN_MARGIN;
      const left = width <= roomRight ? t.anchor.right + TIP_GAP : Math.max(SCREEN_MARGIN, t.anchor.left - TIP_GAP - width);
      const top = Math.max(SCREEN_MARGIN, Math.min(t.anchor.top, window.innerHeight - height - SCREEN_MARGIN));
      if (left !== t.left || top !== t.top) this.tip.set({ ...t, left, top });
    });
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.prices.cancel();
  }

  protected reasonText(p: ItemPriority): string {
    return p.reasonParam ? this.i18n.t(p.reasonKey, { n: p.reasonParam }) : this.i18n.t(p.reasonKey);
  }

  protected quoteOf(v: SlotView): FollowItemQuote | null {
    return this.prices.quotes()[v.priceKey] ?? null;
  }

  protected priceTitle(q: FollowItemQuote | null): string {
    if (!q) return this.i18n.t('follow.items.price.quoteTip');
    if (q.error) return q.error;
    if (q.status === 'ok') return q.fromNinja ? this.i18n.t('follow.items.price.ninjaTip') : this.i18n.t('follow.items.price.minTip', { n: q.total });
    if (q.status === 'none') return this.i18n.t('follow.items.price.none');
    if (q.status === 'auth') return this.i18n.t('follow.items.price.auth');
    if (q.status === 'rate') return this.i18n.t('follow.items.price.rate');
    return this.i18n.t('follow.items.price.quoteTip');
  }

  protected quoteOne(view: SlotView, ev: Event): void {
    ev.stopPropagation();
    if (this.quoteOf(view)?.blocked) {
      bridge.price.openCheck();
      return;
    }
    void this.prices.quoteSingleItem({ key: view.priceKey, item: view.item, tier: view.priority.tier });
  }

  protected showTip(view: SlotView, ev: Event): void {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const anchor = { left: r.left, right: r.right, top: r.top };
    this.tip.set({ slot: view.slot, left: r.right + TIP_GAP, top: r.top, anchor });
  }

  protected hideTip(): void {
    this.tip.set(null);
  }

  // Click on a slot or list item: opens a pre-filtered H4sI... Trade2 URL locally (zero GGG API calls).
  protected searchItem(view: SlotView): void {
    this.hideTip();
    const qUrl = this.quoteOf(view)?.tradeUrl;
    if (qUrl && !qUrl.includes('?q=') && /^https:\/\/pathofexile2\.com\/(?:br\/)?trade\/search\/poe2\/[^/?#]+\/[^/?#]+$/.test(qUrl)) {
      const neutralUrl = qUrl.replace(/^https:\/\/pathofexile2\.com\/br\/trade\//, 'https://pathofexile2.com/trade/');
      void bridge.files.openExternal(neutralUrl).catch(() => {
        if (this.searchTimer) clearTimeout(this.searchTimer);
        this.searchFail.set(true);
        this.searchTimer = setTimeout(() => this.searchFail.set(false), 4000);
      });
      return;
    }
    void openFollowItemTrade(view.item).then((ok) => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchFail.set(!ok);
      if (!ok) this.searchTimer = setTimeout(() => this.searchFail.set(false), 4000);
    });
  }
}
