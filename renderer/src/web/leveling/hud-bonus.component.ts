import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import type { HudQuestItem, HudSnapshot, QuestVerb } from '../background/models';

type HudBonus = HudSnapshot['bonuses'][number];

@Component({
  selector: 'app-hud-bonus',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@let b = bonus();
    @if (steps().length) {
      <span class="txt with-item"
        >@for (s of steps(); track $index) {
          @if (!$first) {
            &ngsp;<span class="arrow">→</span>&ngsp;
          }
          <!-- Spaces inside the spans: a leading space in a @for block is dropped by the template compiler. -->
          <span class="verb">{{ 'hud.bonus.' + s.verb | t }}&ngsp;</span>
          @for (it of s.items; track $index) {
            @if (!$first) {
              <span class="arrow">&ngsp;+&ngsp;</span>
            }
            @if (it.icon) {
              <img class="qi" [src]="it.icon" alt="" />
            }
            <strong class="item">{{ it.name }}</strong>
          }
        }
        @if (showGain()) {
          &ngsp;<span class="arrow">→</span>&ngsp;<span class="gain">{{ b.title }}</span>
        }
        @if (b.where) {
          &ngsp;<span class="where">· {{ b.where }}</span>
        }
      </span>
    } @else {
      <app-icon class="gift" name="gift" [size]="iconSize()" [stroke]="2.2" />
      <span class="txt"
        ><span class="gain">{{ b.title }}</span>
        @if (b.where) {
          &ngsp;<span class="where">· {{ b.where }}</span>
        }
      </span>
    }`,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }
    .qi {
      height: 1.45em;
      width: auto;
      vertical-align: -0.42em;
      margin: -0.2em 0.2em -0.15em 0;
      filter: drop-shadow(0 1px 2px #000);
    }
    .gift {
      flex: none;
    }
    /* Up to two lines: the place comes last and must stay readable. */
    .txt {
      min-width: 0;
      overflow: hidden;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    /* "Hand in Final Letter → Use Book of Specialisation → +2 passive points · Deshar" needs more room. */
    .txt.with-item {
      -webkit-line-clamp: 4;
    }
    .verb {
      color: #e6dccf;
    }
    .item {
      font-weight: 700;
      color: #ffc57e;
    }
    .arrow {
      color: #9a8a76;
    }
    .gain {
      color: #f0c58a;
    }
    .where {
      color: #c9bdad;
    }
  `,
})
export class HudBonusComponent {
  readonly bonus = input.required<HudBonus>();
  readonly iconSize = input(19);

  protected readonly steps = computed(() => {
    const out: { verb: QuestVerb; items: HudQuestItem[] }[] = [];
    for (const it of this.bonus().items ?? []) {
      const last = out[out.length - 1];
      if (last?.verb === it.verb) out[out.length - 1] = { ...last, items: [...last.items, it] };
      else out.push({ verb: it.verb, items: [it] });
    }
    return out;
  });

  protected readonly showGain = computed(() => {
    const b = this.bonus();
    return b.items?.[b.items.length - 1]?.name !== b.title;
  });
}
