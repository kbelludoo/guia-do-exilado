import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { bridge } from '../../background/bridge';

// The window never steals focus from the game, so the field is read-only: wheel/drag change it (Shift = 10), a click opens it for typing.
// Steps on a decimal value leave float noise (0.57 + 1 = 1.5699999…): kept to 2 decimals like the rolls.
const tidy = (n: number): number => Math.round(n * 100) / 100;

@Component({
  selector: 'app-num',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input
      class="num"
      [class.inline]="inline()"
      [class.bare]="bare()"
      [class.long]="(value() ?? '').toString().length > 5"
      type="text"
      inputmode="numeric"
      readonly
      [value]="value() ?? ''"
      [placeholder]="placeholder()"
      [title]="hint()"
      (click)="$event.stopPropagation()"
      (wheel)="wheel($event)"
      (pointerdown)="drag($event)"
      (keydown.enter)="done($event)"
      (blur)="leave($event)"
      (change)="commit($event)"
    />
  `,
  styles: `
    :host {
      display: inline-block;
    }
    input.num {
      width: 52px;
      padding: 2px 5px;
      text-align: right;
      font-size: 14px;
      border-radius: 4px;
      user-select: text;
      appearance: textfield;
      &.inline {
        width: var(--num-w, 42px);
        padding: 0 3px;
        font-size: 13.5px;
        font-family: var(--font-body);
      }
      &.bare {
        width: 100%;
        padding: 0 2px;
        border: 0;
        border-radius: 0;
        background: transparent;
        text-align: center;
        font-size: 14px;
        line-height: 21px;
      }
      &.bare.long {
        padding: 0 1px;
        font-size: 12px;
        letter-spacing: -0.03em;
      }
      &::-webkit-inner-spin-button {
        display: none;
      }
      &[readonly] {
        cursor: ns-resize;
        user-select: none;
        touch-action: none;
      }
    }
  `,
})
export class NumFieldComponent {
  readonly value = input<number | null>(null);
  readonly placeholder = input('');
  readonly inline = input(false);
  // No own border: used inside a shared min/max box.
  readonly bare = input(false);
  readonly hint = input('');
  readonly floor = input(0);
  readonly valueChange = output<number | null>();

  protected wheel(ev: WheelEvent): void {
    ev.preventDefault();
    const cur = this.value();
    const step = ev.shiftKey ? 10 : 1;
    this.valueChange.emit(tidy(Math.max(this.floor(), (cur ?? 0) + (ev.deltaY < 0 ? step : -step))));
  }

  protected drag(ev: PointerEvent): void {
    const el = ev.currentTarget as HTMLInputElement;
    if (!el.readOnly || ev.button !== 0) return;
    ev.preventDefault();
    el.setPointerCapture(ev.pointerId);
    const startY = ev.clientY;
    const base = this.value() ?? 0;
    const unit = ev.shiftKey ? 10 : 1;
    let moved = false;
    let last = 0;
    const move = (e: PointerEvent): void => {
      const dy = startY - e.clientY;
      if (!moved && Math.abs(dy) < 4) return;
      moved = true;
      const steps = Math.trunc(dy / 6);
      if (steps !== last) {
        last = steps;
        this.valueChange.emit(tidy(Math.max(this.floor(), base + steps * unit)));
      }
    };
    const up = (): void => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (!moved) this.edit(el);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  private edit(el: HTMLInputElement): void {
    el.readOnly = false;
    bridge.price.focus();
    el.focus();
    el.select();
  }

  // Gives focus back to the game.
  protected done(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    el.dispatchEvent(new Event('change'));
    el.readOnly = true;
    el.blur();
    bridge.price.blur();
  }

  protected leave(ev: Event): void {
    (ev.target as HTMLInputElement).readOnly = true;
  }

  protected commit(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value.trim();
    if (v === '') return this.valueChange.emit(null);
    const n = Number(v.replace(',', '.'));
    if (Number.isFinite(n)) this.valueChange.emit(n);
    else (ev.target as HTMLInputElement).value = String(this.value() ?? '');
  }
}
