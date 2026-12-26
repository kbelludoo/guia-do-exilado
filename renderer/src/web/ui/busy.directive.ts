import { Directive, computed, effect, input, signal } from '@angular/core';

// A click that starts nothing (a canceled confirmation) forgets the button after this.
const START_MS = 300;

// Buttons that share one "busy" flag: only the clicked one shows the ring (`button[aria-busy]` in styles.scss).
@Directive({
  selector: 'button[appBusy]',
  host: { '(click)': 'clicked()', '[attr.aria-busy]': 'spinning()' },
})
export class BusyDirective {
  readonly appBusy = input.required<unknown>();
  private readonly mine = signal(false);
  private started = false;
  protected readonly spinning = computed(() => (this.appBusy() && this.mine() ? true : null));

  constructor() {
    effect(() => {
      const busy = !!this.appBusy();
      if (!busy && this.started) this.mine.set(false);
      this.started = busy;
    });
  }

  protected clicked(): void {
    if (this.appBusy()) return;
    this.mine.set(true);
    setTimeout(() => !this.started && this.mine.set(false), START_MS);
  }
}
