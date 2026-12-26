import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DataService } from '../background/data.service';
import type { RewardItem } from '../background/models';
import { GameIconComponent } from './game-icon.component';

const KEYWORDS: [RegExp, string][] = [
  [/^waypoints?$/i, 'waypoint'],
  [/^portal$/i, 'portal'],
  [/^checkpoints?$/i, 'checkpoint'],
  [/^(entrada|entrance)$/i, 'entrance'],
  [/^arena$/i, 'arena'],
  [/^(Renly|Una|Leitis|Finn|Zarka|Asala|Alva|Oswald|Dannig|Servi|Shambrin|Halani|Rhodri|Tujen|Hilda|Doryani)$/, 'npc'],
];

// The game art has empty margins.
const ITEM_SCALE = 1.4;

interface TextPart {
  text: string;
  icon?: string;
  img?: string;
}

@Component({
  selector: 'app-guide-text',
  imports: [GameIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (p of parts(); track $index) {@if (p.icon) {<app-game-icon [name]="p.icon" [size]="iconSize()" class="gi" />}@if (p.img) {<img class="qi" [src]="p.img" alt="" [style.height.px]="iconSize() * itemScale" />}<span>{{ p.text }}</span>}`,
  styles: ':host{display:inline} .gi{margin:0 3px 0 1px} .qi{width:auto;vertical-align:middle;margin:-0.3em 3px -0.2em 1px;filter:drop-shadow(0 1px 2px #000)}',
})
export class GuideTextComponent {
  readonly text = input('');
  readonly iconSize = input(16);
  readonly localized = input(false);
  private data = inject(DataService);
  protected readonly itemScale = ITEM_SCALE;
  protected readonly parts = computed<TextPart[]>(() => {
    const text = this.localized() ? this.text() : this.data.localize(this.text());
    const { re, byName } = this.data.itemFinder();
    // split() with one capture group: item names land on the odd positions.
    return (re ? text.split(re) : [text]).flatMap((chunk, i): TextPart[] => {
      const en = i % 2 ? byName.get(chunk) : undefined;
      if (en) return [{ text: chunk, img: this.data.itemIcon(en) }];
      return chunk
        .split(/(\s+)/)
        .filter(Boolean)
        .map((w) => ({ text: w, icon: KEYWORDS.find(([kw]) => kw.test(w.replace(/[.,:;!?)]+$/, '')))?.[1] }));
    });
  });
}

@Component({
  selector: 'app-reward-line',
  imports: [GameIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (from()) {<app-game-icon name="npc" [size]="iconSize()" class="gi" /><span class="from">{{ from() }}:</span>}@for (it of items(); track $index) {<span class="it" [title]="it.label">@if (it.img) {<img class="qi" [src]="it.img" alt="" [style.height.px]="iconSize() * itemScale" />} @else {<app-game-icon [name]="it.icon" [size]="iconSize()" class="gi" />}@if (!compact()) {{{ it.label }}} @else if (qty(it.label)) {{{ qty(it.label) }}}</span>}`,
  styles: `:host{display:inline-flex;flex-wrap:wrap;align-items:center;gap:2px 10px}
    .gi{margin-right:4px} .qi{width:auto;margin:-0.25em 4px -0.25em 0;filter:drop-shadow(0 1px 2px #000)} .from{color:#ffd76a;font-weight:600;margin-right:2px} .it{display:inline-flex;align-items:center;white-space:nowrap}`,
})
export class RewardLineComponent {
  readonly from = input<string | undefined>();
  readonly items = input<RewardItem[]>([]);
  readonly iconSize = input(16);
  readonly compact = input(false);
  protected readonly itemScale = ITEM_SCALE;
  protected qty(label: string): string {
    return /^\d+/.exec(label)?.[0] ?? '';
  }
}
