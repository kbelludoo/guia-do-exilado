import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import type { LootfilterTier } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { FilterGroup } from './lootfilter-groups';
import { SHAPE_PATHS } from './lootfilter-look';
import { LootfilterLookComponent } from './lootfilter-look.component';
import { LootfilterMoveComponent, MoveItem } from './lootfilter-move.component';
import { LootfilterOverridesComponent } from './lootfilter-overrides.component';
import { LootfilterSoundComponent } from './lootfilter-sound.component';
import { GAME_COLORS, classIcon, lookOf, sizeClass, tierId } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

const PEEK = 4;

type TierTab = 'items' | 'look' | 'sound';
type Place = 'shown' | 'hidden' | 'off';

interface Section {
  id: string;
  label: string;
  shown: LootfilterTier[];
  hidden: LootfilterTier[];
  off: LootfilterTier[];
}

const placeOf = (t: LootfilterTier): Place => (!t.enabled ? 'off' : t.visibility === 'Hide' ? 'hidden' : 'shown');

@Component({
  selector: 'app-lootfilter-tiers',
  imports: [NgTemplateOutlet, BusyDirective, TPipe, IconComponent, LootfilterLookComponent, LootfilterMoveComponent, LootfilterOverridesComponent, LootfilterSoundComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lootfilter-tiers.component.html',
  styleUrls: ['./shared.scss', './lootfilter-tiers.component.scss'],
  // A drag cancelled anywhere (or whose card was redrawn) always ends.
  host: { '(document:dragend)': 'dragEnd()' },
})
export class LootfilterTiersComponent {
  private i18n = inject(I18n);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly state = inject(LootfilterState);
  readonly group = input.required<FilterGroup>();

  protected readonly opened = signal<ReadonlySet<string>>(new Set());
  private readonly tab = signal<Readonly<Record<string, TierTab>>>({});
  private readonly unfolded = signal<ReadonlySet<string>>(new Set());
  protected readonly over = signal('');
  protected readonly menu = signal<MoveItem | null>(null);
  protected readonly addingTo = signal('');
  protected readonly addText = signal('');
  private readonly adder = viewChild<ElementRef<HTMLInputElement>>('adder');

  protected readonly tierId = tierId;
  protected readonly look = (t: LootfilterTier) => lookOf(t.style);
  protected readonly size = (t: LootfilterTier) => sizeClass(t.style);
  protected readonly gameColor = (name: string | undefined) => (name && GAME_COLORS[name]) || 'var(--text-2)';
  protected readonly shape = (name: string | undefined) => (name && SHAPE_PATHS[name]) || SHAPE_PATHS['Circle'];
  protected readonly fallbackIcon = (t: LootfilterTier) => classIcon(t.classes);
  protected readonly peek = (t: LootfilterTier) => t.bases.slice(0, PEEK);
  protected readonly more = (t: LootfilterTier) => Math.max(0, t.bases.length - PEEK);

  // Placed once per opening of the list: a tier just hidden stays under the mouse instead of jumping away.
  private readonly opening = computed(() => [this.state.status()?.active?.file, this.group().id, this.state.show()].join('|'));
  private readonly places = computed<ReadonlyMap<string, Place>>(() => {
    this.opening();
    return untracked(() => new Map(this.group().tiers.map((t) => [tierId(t), placeOf(t)])));
  });

  protected readonly sections = computed<Section[]>(() => {
    const show = this.state.show();
    const places = this.places();
    const subs = this.group().subs;
    return subs
      .map((s) => {
        const at = (p: Place) => s.tiers.filter((t) => (places.get(tierId(t)) ?? placeOf(t)) === p);
        return {
          id: s.id,
          label: subs.length < 2 ? '' : s.label ? this.i18n.t(s.label) : (s.text ?? ''),
          shown: show === 'hidden' ? [] : at('shown'),
          hidden: show === 'shown' ? [] : at('hidden'),
          off: show === 'all' ? at('off') : [],
        };
      })
      .filter((s) => s.shown.length + s.hidden.length + s.off.length > 0);
  });

  constructor() {
    afterRenderEffect(() => {
      const id = this.state.reveal();
      const tier = id ? this.group().tiers.find((t) => tierId(t) === id) : undefined;
      if (!tier) return;
      this.state.reveal.set('');
      this.opened.update((open) => new Set([...open, id]));
      if (this.places().get(id) === 'off') this.unfolded.update((open) => new Set([...open, ...this.group().subs.filter((s) => s.tiers.includes(tier)).map((s) => this.foldId(s.id))]));
      // After the tier is drawn open.
      setTimeout(() => {
        const row = this.host.nativeElement.querySelector(`[data-tier="${CSS.escape(id)}"]`);
        row?.scrollIntoView({ block: 'start' });
        row?.querySelector<HTMLElement>('.title')?.focus({ preventScroll: true });
      });
    });
    effect(() => {
      this.opening();
      this.addingTo.set('');
    });
    effect(() => this.adder()?.nativeElement.focus());
  }

  protected listId(t: LootfilterTier): string {
    return 'lf-add-' + t.order;
  }

  protected picture(base: string): string {
    return this.state.icons.get(base);
  }

  protected isOpen(t: LootfilterTier): boolean {
    return this.opened().has(tierId(t));
  }

  protected toggle(t: LootfilterTier): void {
    this.opened.update((open) => this.flip(open, tierId(t)));
  }

  protected offOpen(sub: string): boolean {
    return this.unfolded().has(this.foldId(sub));
  }

  protected toggleOff(sub: string): void {
    this.unfolded.update((open) => this.flip(open, this.foldId(sub)));
  }

  // Several categories have a sub list with the same id.
  private foldId(sub: string): string {
    return this.group().id + '|' + sub;
  }

  private flip(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  }

  protected tabsOf(t: LootfilterTier): TierTab[] {
    const canLook = t.editable && t.enabled;
    return [...(t.bases.length ? ['items' as const] : []), ...(canLook ? ['look' as const, 'sound' as const] : [])];
  }

  protected tabOf(t: LootfilterTier): TierTab | undefined {
    const tabs = this.tabsOf(t);
    const chosen = this.tab()[tierId(t)];
    return chosen && tabs.includes(chosen) ? chosen : tabs[0];
  }

  protected setTab(t: LootfilterTier, tab: TierTab): void {
    this.tab.update((all) => ({ ...all, [tierId(t)]: tab }));
  }

  protected visibility(t: LootfilterTier, show: boolean): void {
    const v = show ? 'Show' : 'Hide';
    if (t.visibility !== v) void this.state.setVisibility(t, v);
  }

  protected dragStart(event: DragEvent, t: LootfilterTier, base: string): void {
    event.dataTransfer?.setData('text/plain', base);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.menu.set(null);
    this.state.dragging.set({ base, from: t });
  }

  protected dragEnd(): void {
    this.state.dragging.set(null);
    this.over.set('');
  }

  protected dragOver(event: DragEvent, t: LootfilterTier): void {
    if (!this.state.canDrop(t)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.over.set(tierId(t));
  }

  protected dragLeave(event: DragEvent, t: LootfilterTier): void {
    // Moving over a card inside the same tier is not leaving it.
    const to = event.relatedTarget as Node | null;
    if (to && (event.currentTarget as Node).contains(to)) return;
    if (this.over() === tierId(t)) this.over.set('');
  }

  protected drop(event: DragEvent, t: LootfilterTier): void {
    event.preventDefault();
    this.over.set('');
    void this.state.dropOn(t);
  }

  protected refuses(t: LootfilterTier): boolean {
    const d = this.state.dragging();
    return !!d && tierId(d.from) !== tierId(t) && !this.state.canDrop(t);
  }

  protected openMenu(event: Event, tier: LootfilterTier, base: string): void {
    event.preventDefault();
    if (!tier.editable) return;
    const card = event.currentTarget as HTMLElement;
    this.menu.set({ base, tier, opener: card.querySelector<HTMLElement>('.item') ?? card });
  }

  protected startAdding(t: LootfilterTier): void {
    this.addText.set('');
    this.addingTo.set(tierId(t));
  }

  protected stopAdding(event: Event): void {
    event.stopPropagation();
    const row = (event.target as HTMLElement).closest('.tier');
    this.addingTo.set('');
    setTimeout(() => row?.querySelector<HTMLElement>('.more-item')?.focus());
  }

  protected canAdd(t: LootfilterTier): boolean {
    const base = this.state.knownBase(t, this.addText());
    return !!base && !t.bases.includes(base);
  }

  protected add(t: LootfilterTier): void {
    if (!this.canAdd(t)) return;
    void this.state.addBase(t, this.addText()).then((ok) => ok && this.addText.set(''));
  }
}
