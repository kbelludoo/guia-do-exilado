import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, linkedSignal, signal } from '@angular/core';
import { bridge, type FollowCardState } from '../../../background/bridge';
import { ConfigService } from '../../../background/config.service';
import type { FollowItem } from '../../../background/models';
import { buildSearches } from '../../../gems/gem-logic';
import { I18n, TPipe } from '../../../i18n/i18n';
import { IconComponent } from '../../../ui/icon.component';
import { keyLabel } from '../../../ui/key-label';
import { OverlayHeroComponent } from '../../../ui/overlay-hero.component';
import { GemChainComponent } from '../../../gems/gem-chain.component';
import { demoFollowCardState } from '../follow-demo';
import { levelStageIndex, nextStart, nextSummary, stageChange, stageSteps, type GemColor } from './follow-card-view';
import { FollowGemData } from './follow-gem-data';
import { FollowArtService } from '../follow-art.service';
import { FollowItemTips } from '../follow-item-tip.service';
import { openFollowItemTrade } from '../follow-item-trade';
import { ItemBoxComponent } from '../../../price-check/trade/item-box.component';
import type { TipItem } from '../../../price-check/trade/price-tip';

interface GemView {
  key: string;
  en: string;
  name: string;
  color: GemColor;
  icon: string;
  isNew: boolean;
}

interface GroupView {
  key: string;
  enabled: boolean;
  head: GemView | null;
  rest: GemView[];
  label: string;
  searches: string[];
  split: boolean;
  tooLong: boolean;
}

interface TypeSearch {
  type: 'skill' | 'support';
  count: number;
  searches: string[];
  split: boolean;
}

interface ItemTip {
  item: FollowItem;
  // Drawn by the same box as the price check eye.
  box: TipItem;
  top: number | null;
  bottom: number | null;
  maxH: number;
}

const COPIED_MS = 1500;
const MAX_ITEMS = 4;
const TIP_GAP = 4;
const MAX_NAMED = 4;
// Past this the full-size dots touch each other.
const MAX_BIG_DOTS = 17;
const SLOT_KEYS = new Set(['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'ring1', 'ring2', 'ring3', 'belt']);

// Nothing is read from the screen; the main window publishes the build and the level. Browser test: #/follow?demo=1.
@Component({
  selector: 'app-follow-card',
  imports: [TPipe, IconComponent, OverlayHeroComponent, GemChainComponent, ItemBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './follow-card.component.html',
  styleUrl: './follow-card.component.scss',
})
export class FollowCardComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  private gems = inject(FollowGemData);
  private tips = inject(FollowItemTips);
  protected art = inject(FollowArtService);

  // Changes right away on click, then follows the saved value.
  protected readonly pinned = linkedSignal(() => this.cfg.config().follow?.pinned === true);
  protected readonly state = signal<FollowCardState | null>(null);
  protected readonly copied = signal('');
  protected readonly searchFail = signal(false);
  private copiedTimer: ReturnType<typeof setTimeout> | null = null;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly keys = computed(() => {
    const hk = this.cfg.config().hotkeys;
    return { open: keyLabel(hk.followBuild), tree: keyLabel(hk.passiveTree) };
  });

  protected readonly build = computed(() => this.state()?.build ?? null);
  protected readonly stages = computed(() => this.build()?.stages ?? []);
  private readonly starts = computed(() => this.state()?.starts ?? []);
  protected readonly level = computed(() => this.state()?.level ?? null);
  protected readonly index = computed(() => {
    const n = this.stages().length;
    const cur = this.state()?.current ?? -1;
    return n ? Math.max(0, Math.min(n - 1, cur)) : -1;
  });
  protected readonly stage = computed(() => this.stages()[this.index()] ?? null);
  private readonly here = computed(() => {
    const at = this.state()?.here;
    return at != null && at >= 0 ? at : levelStageIndex(this.starts(), this.level());
  });
  protected readonly steps = computed(() => stageSteps(this.stages(), this.starts(), this.here(), this.level()));
  protected readonly maxBigDots = MAX_BIG_DOTS;
  // More stages than this and the names would not fit: only the dots stay.
  protected readonly named = computed(() => this.steps().length <= MAX_NAMED);
  protected readonly start = computed(() => this.starts()[this.index()] ?? null);
  protected readonly end = computed(() => {
    const next = nextStart(this.starts(), this.index());
    return next == null ? null : next - 1;
  });
  private readonly base = computed(() => this.state()?.bases[this.index()] ?? -1);
  private readonly change = computed(() => stageChange(this.stages(), this.index(), this.base()));
  protected readonly removed = computed(() => this.change().removed.map((n) => this.gems.name(n)));

  protected readonly groups = computed<GroupView[]>(() => {
    const added = this.change().added;
    return (this.stage()?.groups ?? [])
      .filter((g) => g.gems.length)
      .map((g, gi) => {
        const views = g.gems.map((x, i) => this.gemView(x.name, `${gi}-${i}`, added.has(x.name)));
        const at = g.gems.findIndex((x) => !x.support);
        const head = at >= 0 ? views[at] : null;
        const { searches, split, tooLong } = buildSearches(views.map((v) => v.name));
        const label = head?.name ?? views[0].name;
        return { key: String(gi), enabled: g.enabled !== false, head, rest: views.filter((_, i) => i !== at), label, searches, split, tooLong };
      });
  });

  protected readonly picture = computed(() => this.groups().find((g) => g.head?.icon)?.head?.icon ?? '');

  // Same split as the Caps gem overlay: every skill, then every support of the stage.
  protected readonly allOfType = computed<TypeSearch[]>(() => {
    const groups = this.stage()?.groups ?? [];
    const out: TypeSearch[] = [];
    for (const type of ['skill', 'support'] as const) {
      const names = groups.flatMap((g) => g.gems).filter((x) => (x.support || this.gems.isSupport(x.name)) === (type === 'support')).map((x) => this.gems.name(x.name));
      const { searches, split } = buildSearches(names);
      if (searches.length) out.push({ type, count: new Set(names).size, searches, split });
    }
    return out;
  });
  protected readonly anySplit = computed(() => this.allOfType().some((s) => s.split));

  protected readonly points = computed(() => {
    const tree = this.stage()?.tree;
    return tree ? { added: this.change().addedNodes, total: tree.nodes.length, first: this.base() < 0 } : null;
  });

  protected readonly items = computed(() => (this.stage()?.items ?? []).slice(0, MAX_ITEMS));
  // Hover detail of an item; cleared when the stage changes under the mouse.
  protected readonly tip = linkedSignal<unknown, ItemTip | null>({ source: this.stage, computation: () => null });
  protected readonly notes = computed(() => (this.stage()?.notes ?? '').trim());

  protected readonly next = computed(() => {
    const sum = nextSummary(this.stages(), this.index(), (n) => this.gems.isSupport(n));
    if (!sum) return null;
    const title = this.stages()[this.index() + 1]?.title ?? '';
    const level = this.starts()[this.index() + 1] ?? null;
    const skill = sum.skill ? this.gemView(sum.skill, 'next', false) : null;
    return { ...sum, title, level, skill };
  });

  private readonly demo = /[?&]demo=1\b/.test(location.hash);
  private subs: (() => void)[] = [];
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.gems.load();
    this.art.load();
    this.subs.push(bridge.follow.onState((s) => this.state.set(s)));
    if (this.demo) this.state.set(demoFollowCardState(this.cfg.config().ui?.lang === 'en'));
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => this.reportSize());
    this.ro.observe(this.host.nativeElement as HTMLElement);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
    if (this.copiedTimer) clearTimeout(this.copiedTimer);
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }

  // Taller than the window: the body scrolls, and the hidden part still counts so the window can grow.
  private reportSize(): void {
    const card = (this.host.nativeElement as HTMLElement).querySelector('.fc') as HTMLElement | null;
    if (!card) return;
    const r = card.getBoundingClientRect();
    const body = card.querySelector('.fc-body') as HTMLElement | null;
    const hidden = body ? body.scrollHeight - body.clientHeight : 0;
    bridge.follow.size(Math.ceil(r.width) + 8, Math.ceil(r.height + hidden) + 8);
  }

  private gemView(en: string, key: string, isNew: boolean): GemView {
    return { key, en, name: this.gems.name(en), color: this.gems.color(en), icon: this.gems.icon(en), isNew };
  }

  protected itemName(it: FollowItem): string {
    return this.tips.name(it);
  }

  protected slotKey(it: FollowItem): string {
    if (SLOT_KEYS.has(it.slot)) return 'followCard.slot.' + it.slot.replace(/\d$/, '');
    return it.slot.startsWith('flask') ? 'followCard.slot.flask' : 'followCard.slot.charm';
  }

  protected rarityClass(it: FollowItem): string {
    return ['unique', 'rare', 'magic'].includes(it.rarity) ? it.rarity : 'normal';
  }

  // Opens toward the side with more room, inside the card: the window size stays the same.
  protected showTip(it: FollowItem, ev: Event): void {
    const card = (this.host.nativeElement as HTMLElement).querySelector('.fc');
    const row = ev.currentTarget as HTMLElement | null;
    if (!card || !row) return;
    const c = card.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const above = r.top - c.top - TIP_GAP * 2;
    const below = c.bottom - r.bottom - TIP_GAP * 2;
    this.tip.set(
      above >= below
        ? { item: it, box: this.tips.tip(it), top: null, bottom: c.bottom - r.top + TIP_GAP, maxH: above }
        : { item: it, box: this.tips.tip(it), top: r.bottom - c.top + TIP_GAP, bottom: null, maxH: below },
    );
  }

  protected hideTip(): void {
    this.tip.set(null);
  }

  // Click on a suggested item: opens the official Trade search for it in the default browser.
  protected searchItem(it: FollowItem): void {
    this.hideTip();
    void openFollowItemTrade(it).then((ok) => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.searchFail.set(!ok);
      if (!ok) this.searchTimer = setTimeout(() => this.searchFail.set(false), 4000);
    });
  }

  // One click = one copy (nothing is sent to the game).
  protected copy(g: GemView): void {
    const search = buildSearches([g.name]).searches[0];
    if (search) this.write(search, this.i18n.t('followCard.copied', { name: g.name }));
  }

  protected copyGroup(g: GroupView, part: number): void {
    const name = g.split ? `${g.label} · ${this.i18n.t('gemsov.partBtn', { n: part + 1 })}` : g.label;
    this.write(g.searches[part], this.i18n.t('followCard.copiedGroup', { name }));
  }

  protected copyType(s: TypeSearch, part: number): void {
    const label = this.i18n.t(s.type === 'skill' ? 'followCard.allSkills' : 'followCard.allSupports');
    const name = s.split ? `${label} · ${this.i18n.t('gemsov.partBtn', { n: part + 1 })}` : label;
    this.write(s.searches[part], this.i18n.t('followCard.copied', { name }));
  }

  private write(search: string | undefined, message: string): void {
    if (!search) return;
    // The "copied" note only shows when the copy really worked.
    void bridge.clipboard
      .write(search)
      .then(() => {
        this.copied.set(message);
        if (this.copiedTimer) clearTimeout(this.copiedTimer);
        this.copiedTimer = setTimeout(() => this.copied.set(''), COPIED_MS);
      })
      .catch(() => undefined);
  }

  protected close(): void {
    bridge.follow.close();
  }

  protected setPinned(on: boolean): void {
    this.pinned.set(on);
    bridge.follow.pin(on);
  }

  protected dragStart(): void {
    bridge.follow.dragStart();
  }

  protected dragEnd(): void {
    bridge.follow.dragEnd();
  }
}
