import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CharacterImportResult } from '../background/bridge';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';

const ERROR_KEYS: Record<string, string> = {
  'not-pob': 'character.err.notPob',
  empty: 'character.err.empty',
  fetch: 'character.err.fetch',
  invalid: 'character.err.invalid',
  file: 'character.err.file',
};

// Code, link or file of the player's character: My character and the Upgrader share it.
@Component({
  selector: 'app-character-paste',
  imports: [TPipe, FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <textarea spellcheck="false" [rows]="rows()" [ngModel]="code()" (ngModelChange)="code.set($event)" [placeholder]="'character.placeholder' | t" [attr.aria-label]="'character.paste' | t"></textarea>
    @if (error()) {
      <p class="err" role="alert">{{ error() }}</p>
    }
    <div class="acts">
      <button type="button" class="btn" [disabled]="saving()" (click)="openFile()"><app-icon name="folder" [size]="15" /> {{ 'character.file' | t }}</button>
      <span></span>
      <ng-content />
      <button type="button" class="btn primary" [disabled]="saving() || !code().trim()" (click)="save()">{{ (saving() ? 'character.saving' : 'character.save') | t }}</button>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
      width: 100%;
    }
    textarea {
      width: 100%;
      resize: vertical;
      font-size: var(--fs-sm);
    }
    .err {
      margin: 0;
      color: #f7b3aa;
      font-size: var(--fs-sm);
    }
    .acts {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      span {
        flex: 1;
      }
    }
  `,
})
export class CharacterPasteComponent {
  private readonly pob = inject(PobService);
  private readonly i18n = inject(I18n);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroyRef = inject(DestroyRef);
  readonly rows = input(4);
  readonly focus = input(false);
  readonly saved = output<void>();

  protected readonly code = signal('');
  protected readonly saving = signal(false);
  protected readonly error = signal('');

  constructor() {
    afterNextRender(() => {
      if (this.focus()) this.host.querySelector('textarea')?.focus();
    });
  }

  protected save(): Promise<void> {
    return this.run(() => this.pob.setCharacter(this.code()));
  }

  protected openFile(): Promise<void> {
    return this.run(() => this.pob.openCharacterFile());
  }

  private async run(read: () => Promise<CharacterImportResult>): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const res = await read();
      if (res.ok) {
        this.code.set('');
        // The new character may already have replaced the page this was on.
        if (!this.destroyRef.destroyed) this.saved.emit();
      } else if (res.code !== 'cancelled') this.error.set(this.i18n.t(ERROR_KEYS[res.code] ?? 'character.err.invalid'));
    } catch {
      this.error.set(this.i18n.t('character.err.invalid'));
    } finally {
      this.saving.set(false);
    }
  }
}
