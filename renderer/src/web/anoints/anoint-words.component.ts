import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { type KeywordChip, type WordPicks, nextPick } from './anoint-logic';

const WORDS_SHOWN = 16;

type WordState = 'want' | 'avoid' | '';

// Words found in the passives: each click goes want, avoid, off.
@Component({
  selector: 'app-anoint-words',
  imports: [TPipe],
  host: {
    '(pointerenter)': 'hold()',
    '(pointerleave)': 'release()',
    '(focusin)': 'hold()',
    '(focusout)': 'leave($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="words" [class.open]="all()">
      @for (w of view(); track w.word) {
        <button class="kw" [class]="w.state" (click)="pick(w.word)" (contextmenu)="avoid($event, w.word)" [attr.aria-label]="w.state ? w.word + ': ' + ('rxb.' + w.state | t) : w.word">
          @if (w.state) {
            <span class="mark" aria-hidden="true">{{ w.state === 'want' ? '✓' : '✕' }}</span>
          }
          {{ w.word }}
          @if (!w.state && w.count) {
            <small>{{ w.count }}</small>
          }
        </button>
      }
    </div>
    @if (chips().length > limit) {
      <button class="link-btn" [attr.aria-expanded]="all()" (click)="toggleAll()">{{ (all() ? 'anoints.fewerKeywords' : 'anoints.moreKeywords') | t: { n: chips().length - limit } }}</button>
    }
  `,
  styleUrl: './anoint-words.component.scss',
})
export class AnointWordsComponent {
  readonly chips = input.required<readonly KeywordChip[]>();
  readonly picks = model.required<WordPicks>();

  protected readonly limit = WORDS_SHOWN;
  protected readonly all = signal(false);
  // Words and counts stay put while the mouse or the keyboard is on them, or the second click would land on another word.
  private readonly held = signal<readonly KeywordChip[] | null>(null);

  private readonly fresh = computed<readonly KeywordChip[]>(() => {
    const { want, avoid } = this.picks();
    const chips = this.all() ? this.chips() : this.chips().slice(0, WORDS_SHOWN);
    return [...[...want, ...avoid].map((word) => ({ word, count: 0 })), ...chips];
  });
  protected readonly view = computed(() => {
    const { want, avoid } = this.picks();
    return (this.held() ?? this.fresh()).map((chip) => {
      const state: WordState = want.includes(chip.word) ? 'want' : avoid.includes(chip.word) ? 'avoid' : '';
      return { ...chip, state };
    });
  });

  protected hold(): void {
    if (!this.held()) this.held.set(this.fresh());
  }

  protected release(): void {
    this.held.set(null);
  }

  protected leave(ev: FocusEvent): void {
    const host = ev.currentTarget as HTMLElement;
    if (!host.contains(ev.relatedTarget as Node | null) && !host.matches(':hover')) this.release();
  }

  protected pick(word: string): void {
    const { want, avoid } = this.picks();
    this.picks.set(nextPick(word, want, avoid));
  }

  protected avoid(ev: Event, word: string): void {
    ev.preventDefault();
    const { want, avoid } = this.picks();
    if (!avoid.includes(word)) this.picks.set({ want: want.filter((w) => w !== word), avoid: [...avoid, word] });
  }

  protected toggleAll(): void {
    this.all.set(!this.all());
    this.held.set(this.fresh());
  }
}
