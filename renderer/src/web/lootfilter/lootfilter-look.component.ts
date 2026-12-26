import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import type { LootfilterIntent, LootfilterStyle, LootfilterTier } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import {
  COLOR_PARTS,
  FONT_DEFAULT,
  FONT_MAX,
  FONT_MIN,
  MINIMAP_SIZES,
  SHAPE_PATHS,
  SWATCHES,
  ColorPart,
  alphaOf,
  colorValues,
  effectValues,
  minimapValues,
  pasteIntents,
  toHex,
  toPercent,
} from './lootfilter-look';
import { GAME_COLORS, lookOf } from './lootfilter-text';
import { LootfilterState } from './lootfilter.state';

type MapIcon = NonNullable<LootfilterStyle['minimap']>;

const NEW_ICON: MapIcon = { size: 1, color: 'White', shape: 'Circle' };
// In the game size 0 is the largest icon.
const ICON_PX = [26, 21, 16];

@Component({
  selector: 'app-lootfilter-look',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lootfilter-look.component.html',
  styleUrls: ['./shared.scss', './lootfilter-look.component.scss'],
})
export class LootfilterLookComponent {
  protected readonly state = inject(LootfilterState);
  readonly tier = input.required<LootfilterTier>();

  protected readonly parts = COLOR_PARTS;
  protected readonly swatches = SWATCHES;
  protected readonly shapes = Object.entries(SHAPE_PATHS);
  protected readonly colors = Object.entries(GAME_COLORS);
  // Small first; in the game 0 is the largest.
  protected readonly sizes = [...MINIMAP_SIZES].reverse();
  protected readonly fontMin = FONT_MIN;
  protected readonly fontMax = FONT_MAX;

  private readonly pending = signal(0);
  protected readonly dragging = signal(false);
  // What the controls show. While dragging or saving, an older answer must not move them back.
  protected readonly draft = linkedSignal<{ saved: LootfilterStyle; held: boolean }, LootfilterStyle>({
    source: () => ({ saved: this.tier().style, held: this.dragging() || this.pending() > 0 }),
    computation: (s, previous) => (s.held && previous ? previous.value : s.saved),
  });
  private readonly lastColor = signal<Partial<Record<ColorPart, number[]>>>({});
  protected readonly part = signal<ColorPart>('text');

  private readonly partInfo = computed(() => COLOR_PARTS.find((p) => p.part === this.part())!);
  protected readonly partLabel = computed(() => this.partInfo().labelKey);
  protected readonly color = computed(() => this.draft()[this.part()]);
  // A color switched off keeps showing the one it had.
  private readonly shownColor = computed(() => this.color() ?? this.lastColor()[this.part()] ?? this.partInfo().fallback);
  protected readonly hex = computed(() => toHex(this.shownColor()));
  protected readonly opacity = computed(() => toPercent(this.shownColor()));

  protected readonly look = computed(() => lookOf(this.draft()));
  protected readonly fontSize = computed(() => this.draft().fontSize ?? FONT_DEFAULT);
  protected readonly scale = computed(() => this.fontSize() / FONT_DEFAULT);
  protected readonly sizeFill = computed(() => `${((this.fontSize() - FONT_MIN) / (FONT_MAX - FONT_MIN)) * 100}%`);
  protected readonly custom = computed(() => !!this.color() && !(SWATCHES as readonly string[]).includes(this.hex()));
  protected readonly label = computed(() => {
    const base = this.tier().bases[0];
    return base ? this.state.displayName(base) : this.state.nameOf(this.tier());
  });

  protected readonly changed = computed(() => {
    const t = this.tier();
    return (this.state.view()?.intents ?? []).some(
      (i) => (i.type === 'set-action' || i.type === 'set-sound') && i.target.type === t.type && i.target.tier === t.tier,
    );
  });

  protected readonly canPaste = computed(() => {
    const source = this.state.lookClipboard();
    return !!source && pasteIntents(source, this.tier()).length > 0;
  });

  protected chip(part: ColorPart): string {
    const value = this.draft()[part];
    return value ? toHex(value) : 'transparent';
  }

  protected iconPx(size: number): number {
    return ICON_PX[size] ?? ICON_PX[1];
  }

  protected gameColor(name: string | undefined): string {
    return (name && GAME_COLORS[name]) || 'var(--text-2)';
  }

  protected shapePath(name: string): string {
    return SHAPE_PATHS[name] ?? SHAPE_PATHS['Circle'];
  }

  protected clearColor(): void {
    const current = this.color();
    if (!current) return;
    this.lastColor.update((last) => ({ ...last, [this.part()]: current }));
    void this.commit({ [this.part()]: undefined }, this.partInfo().action, []);
  }

  // While dragging: preview only.
  protected previewColor(hex: string): void {
    this.preview({ [this.part()]: colorValues(hex, this.alpha()).map(Number) });
  }

  protected previewOpacity(percent: number): void {
    this.preview({ [this.part()]: colorValues(this.hex(), alphaOf(percent)).map(Number) });
  }

  protected setColor(hex: string): void {
    this.saveColor(colorValues(hex, this.alpha()));
  }

  protected setOpacity(percent: number): void {
    this.saveColor(colorValues(this.hex(), alphaOf(percent)));
  }

  // The exact opacity of the filter, not the rounded percentage.
  private alpha(): number {
    return this.shownColor()[3] ?? 255;
  }

  private saveColor(values: string[]): void {
    void this.commit({ [this.part()]: values.map(Number) }, this.partInfo().action, values);
  }

  protected previewSize(value: string): void {
    this.preview({ fontSize: Number(value) });
  }

  protected setSize(value: string): void {
    void this.commit({ fontSize: Number(value) }, 'SetFontSize', [value]);
  }

  protected setIcon(patch: Partial<MapIcon> | null): void {
    // "No icon" on a tier without one would write a line that switches off an earlier rule's icon.
    if (!patch && !this.draft().minimap) return;
    const icon = patch ? { ...(this.draft().minimap ?? NEW_ICON), ...patch } : undefined;
    void this.commit({ minimap: icon }, 'MinimapIcon', minimapValues(icon));
  }

  protected setBeam(color: string | null): void {
    if (!color && !this.draft().effect) return;
    const effect = color ? { color, temp: this.draft().effect?.temp ?? false } : undefined;
    void this.commit({ effect }, 'PlayEffect', effectValues(effect));
  }

  protected setBeamTemp(temp: boolean): void {
    const current = this.draft().effect;
    if (!current) return;
    const effect = { ...current, temp };
    void this.commit({ effect }, 'PlayEffect', effectValues(effect));
  }

  protected paste(): void {
    const source = this.state.lookClipboard();
    if (!source) return;
    // Every key spelled out, so what the copied tier does not have also leaves the screen at once.
    const { text, border, background, fontSize, effect, minimap } = source;
    void this.save({ text, border, background, fontSize, effect, minimap }, pasteIntents(source, this.tier()));
  }

  private preview(patch: Partial<LootfilterStyle>): void {
    // Held first: the draft must not be recomputed from the filter after this change.
    this.dragging.set(true);
    this.draft.set({ ...this.draft(), ...patch });
  }

  private commit(patch: Partial<LootfilterStyle>, action: string, values: string[]): Promise<void> {
    const target = { type: this.tier().type, tier: this.tier().tier };
    return this.save(patch, [{ type: 'set-action', target, action, values }]);
  }

  // Once nothing is pending the draft follows the filter again, so a refused change leaves the screen.
  private async save(patch: Partial<LootfilterStyle>, intents: LootfilterIntent[]): Promise<void> {
    this.draft.set({ ...this.draft(), ...patch });
    this.pending.update((n) => n + 1);
    this.dragging.set(false);
    try {
      await this.state.setLook(intents);
    } finally {
      this.pending.update((n) => n - 1);
    }
  }
}
