import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { ModalComponent } from '../ui/modal.component';
import { SlideIndicatorDirective } from '../ui/slide-indicator.directive';
import { TempleBuildComponent } from './temple-build.component';
import { NAME_MAX } from './temple-codec';
import { TempleReadyComponent } from './temple-ready.component';
import { TempleRulesComponent } from './temple-rules.component';
import { TempleRunComponent } from './temple-run.component';
import { SAVED_MAX, TempleStore, type TempleTab } from './temple.store';

const TABS: readonly { readonly id: TempleTab; readonly icon: string }[] = [
  { id: 'build', icon: 'edit' },
  { id: 'run', icon: 'target' },
  { id: 'ready', icon: 'layers' },
  { id: 'rules', icon: 'book' },
];

@Component({
  selector: 'app-temple',
  imports: [TPipe, IconComponent, ModalComponent, SlideIndicatorDirective, TempleBuildComponent, TempleReadyComponent, TempleRulesComponent, TempleRunComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './temple.component.html',
  styleUrl: './temple.component.scss',
  host: { '(click)': 'keepFocus($event)' },
})
export class TempleComponent {
  protected readonly store = inject(TempleStore);
  protected readonly tabs = TABS;
  protected readonly nameMax = NAME_MAX;
  protected readonly savedMax = SAVED_MAX;
  protected readonly dialog = signal<'save' | 'paste' | null>(null);
  protected readonly name = signal('');
  protected readonly code = signal('');
  protected readonly badCode = signal(false);

  // Many buttons go away once clicked (rounds, tabs, deletes): the keyboard stays where they were.
  protected keepFocus(ev: Event): void {
    const trail = ev.composedPath();
    setTimeout(() => {
      if (document.activeElement !== document.body) return;
      const near = trail.find((el): el is HTMLElement => el instanceof HTMLElement && el.isConnected);
      if (!near || near === document.body) return;
      if (!near.hasAttribute('tabindex')) near.tabIndex = -1;
      near.focus({ preventScroll: true });
    });
  }

  protected openSave(): void {
    this.name.set(this.store.openSaved()?.name ?? '');
    this.dialog.set('save');
  }

  protected save(asNew: boolean): void {
    if (this.store.save(this.name(), asNew)) this.dialog.set(null);
  }

  protected openPaste(): void {
    this.code.set('');
    this.badCode.set(false);
    this.dialog.set('paste');
  }

  protected paste(): void {
    if (this.store.paste(this.code())) this.dialog.set(null);
    else this.badCode.set(true);
  }

  protected typed(ev: Event): string {
    return (ev.target as HTMLInputElement | HTMLTextAreaElement).value;
  }
}
