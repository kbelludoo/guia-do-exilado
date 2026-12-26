import { DestroyRef, Directive, ElementRef, HostListener, inject, output } from '@angular/core';

// Put it on the container that has the button AND the panel. App rule: clicking outside always closes.
@Directive({ selector: '[appClickOutside]' })
export class ClickOutsideDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly appClickOutside = output<void>();
  private gone = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.gone = true));
  }

  @HostListener('document:mousedown', ['$event'])
  protected onDown(ev: MouseEvent): void {
    if (this.host.nativeElement.contains(ev.target as Node)) return;
    // Closes after the click: closing on the press moves the page, and the button under the mouse loses its click.
    window.addEventListener('mouseup', () => setTimeout(() => !this.gone && this.appClickOutside.emit()), { once: true, capture: true });
  }

  @HostListener('document:keydown.escape')
  protected onEsc(): void {
    this.appClickOutside.emit();
  }
}
