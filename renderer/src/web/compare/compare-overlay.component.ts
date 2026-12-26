import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, viewChild } from '@angular/core';
import { bridge, type CompareOverlayState } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { ItemLangService } from '../item-check/item-lang.service';
import { untranslatedMods } from '../../parser/item-lang';
import { holdDrag, startsDrag } from '../ui/hold-drag';
import { CompareCardComponent } from './compare-card.component';

const KNOWN_ERRORS = new Set([
  'UNSUPPORTED_GAME_LANGUAGE',
  'ITEM_UNSUPPORTED',
  'ITEM_PARSE_FAILED',
  'WORKER_UNHEALTHY',
  'POB_PATH_INVALID',
  'POB_BOOT_FAILED',
  'POB_FIRST_RUN',
  'BUILD_NOT_FOUND',
  'LOADOUT_NOT_FOUND',
  'TRANSLATION_FAILED',
]);

@Component({
  selector: 'app-compare-overlay',
  imports: [TPipe, CompareCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './compare-overlay.component.html',
  styleUrl: './compare-overlay.component.scss',
})
export class CompareOverlayComponent implements OnDestroy {
  private readonly card = viewChild<ElementRef<HTMLElement>>('card');
  private i18n = inject(I18n);
  private lang = inject(ItemLangService);
  private unsub: (() => void) | null = null;
  private ro: ResizeObserver | null = null;
  private lastSeq = -1;
  private translatedSeq = -1;

  protected readonly state = signal<CompareOverlayState | null>(null);
  protected readonly selectedSlot = signal('');
  // Kept from one item to the next.
  protected readonly expanded = signal(false);
  protected readonly dragging = signal(false);
  // Modifiers PoB2 received still in Portuguese: it ignores them.
  protected readonly untranslated = signal(0);

  private readonly errorCode = computed(() => {
    const code = String(this.state()?.code || '');
    return KNOWN_ERRORS.has(code) ? code : '';
  });

  protected readonly errorTitle = computed(() =>
    this.i18n.t(this.errorCode() ? `compare.err.${this.errorCode()}.title` : 'compare.err.generic.title'),
  );

  // The engine's own message is English and may hold folder paths.
  protected readonly errorBody = computed(() =>
    this.i18n.t(this.errorCode() ? `compare.err.${this.errorCode()}.body` : 'compare.err.generic.body'),
  );

  constructor() {
    document.body.classList.add('hud-mode');
    // The card itself is watched: the page stops growing at the window's height, the card does not.
    effect(() => {
      const el = this.card()?.nativeElement;
      this.ro?.disconnect();
      if (!el) return;
      this.ro = new ResizeObserver(() => bridge.compare.size(Math.ceil(el.getBoundingClientRect().height) + 8));
      this.ro.observe(el);
    });
    this.unsub = bridge.compare.onState((next) => {
      if (next.seq !== undefined && next.seq !== this.lastSeq) {
        this.lastSeq = next.seq ?? -1;
        this.selectedSlot.set(next.data?.recommended_slot || '');
        this.untranslated.set(0);
      }
      this.state.set(next);
      if (next.translate && next.seq !== undefined && next.seq !== this.translatedSeq) {
        this.translatedSeq = next.seq;
        void this.translate(next.seq, next.raw);
      }
    });
  }

  private async translate(seq: number, raw: string): Promise<void> {
    try {
      const err = await this.lang.load();
      if (err) return bridge.compare.translated(seq, null);
      const text = this.lang.translate(raw);
      bridge.compare.translated(seq, text);
      if (seq === this.lastSeq) this.untranslated.set(this.countUntranslated(raw, text));
    } catch {
      bridge.compare.translated(seq, null);
    }
  }

  private countUntranslated(raw: string, text: string): number {
    try {
      return untranslatedMods(raw, text);
    } catch {
      return 0;
    }
  }

  ngOnDestroy(): void {
    this.stopListening?.();
    // Closed mid-drag: the window must still hear that the drag ended.
    if (this.dragging()) bridge.compare.dragEnd();
    this.unsub?.();
    this.ro?.disconnect();
  }

  protected togglePin(): void {
    bridge.compare.pin(!this.state()?.pinned);
  }

  protected close(): void {
    bridge.compare.close();
  }

  private stopListening: (() => void) | null = null;

  protected down(e: MouseEvent): void {
    if (!startsDrag(e)) return;
    e.preventDefault();
    this.stopListening?.();
    this.stopListening = holdDrag(() => {
      this.stopListening = null;
      this.dragging.set(false);
      bridge.compare.dragEnd();
    });
    this.dragging.set(true);
    bridge.compare.dragStart();
  }
}
