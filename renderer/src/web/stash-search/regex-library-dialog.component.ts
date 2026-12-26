import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnInit, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import type { SavedString } from '../background/models';
import { TPipe } from '../i18n/i18n';
import { GROUP_LABEL, LIB_GROUPS, type LibGroup, libGroup } from './regex-library-cards';
import { RegexState } from './regex.state';

const F6_SLOTS = 9;

export type LibDialog = { mode: 'text'; item: SavedString | null } | { mode: 'import' } | { mode: 'order' };

@Component({
  selector: 'app-regex-library-dialog',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-library-dialog.component.html',
  styleUrls: ['./regex-common.scss', './regex-library-dialog.component.scss'],
})
export class RegexLibraryDialogComponent implements OnInit {
  readonly dialog = input.required<LibDialog>();
  readonly closed = output<void>();

  protected readonly state = inject(RegexState);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly slots = F6_SLOTS;
  protected readonly groups = LIB_GROUPS;
  protected readonly groupLabel = GROUP_LABEL;
  protected readonly name = signal('');
  protected readonly group = signal<LibGroup>('vendor');
  protected readonly text = signal('');
  protected readonly importText = signal('');
  protected readonly dragId = signal<string | null>(null);

  protected readonly item = computed(() => {
    const d = this.dialog();
    return d.mode === 'text' ? d.item : null;
  });
  protected readonly title = computed(() => {
    const mode = this.dialog().mode;
    if (mode === 'import') return 'map.profile.import';
    if (mode === 'order') return 'rxl.f6.order';
    return this.item() ? 'regex.saved.editText' : 'rxl.new';
  });

  ngOnInit(): void {
    const s = this.item();
    if (s) {
      this.name.set(s.name);
      this.group.set(libGroup(s));
      this.text.set(s.variants.join('\n'));
    }
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.panel input, .panel textarea, .panel .p-actions button')?.focus(), { injector: this.injector });
  }

  protected readonly variants = computed(() =>
    this.text()
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean),
  );

  // None over the game limit (the game would cut the rest).
  protected readonly canSave = computed(() => {
    const v = this.variants();
    return !!this.name().trim() && v.length > 0 && v.every((x) => x.length <= this.state.limit);
  });

  protected save(): void {
    if (!this.canSave()) return;
    this.state.saveText(this.item(), { name: this.name(), group: this.group(), variants: this.variants() });
    this.closed.emit();
  }

  protected doImport(): void {
    if (this.state.importCollection(this.importText())) this.closed.emit();
  }

  // A stray click outside must not throw away pasted or typed text.
  protected backdropClose(): void {
    const s = this.item();
    const typed = this.importText().trim() || this.text() !== (s?.variants.join('\n') ?? '') || this.name() !== (s?.name ?? '');
    if (!typed) this.closed.emit();
  }

  protected move(id: string, dir: -1 | 1): void {
    const list = this.state.f6List();
    const target = list[list.findIndex((s) => s.id === id) + dir];
    if (!target) return;
    this.state.moveFav(id, target.id);
    // The row moved in the page, which drops the focus; at an end that arrow is off, so the other one takes it.
    afterNextRender(
      () => {
        const row = this.host.nativeElement.querySelector(`[data-slot="${CSS.escape(id)}"]`);
        const same = row?.querySelector<HTMLButtonElement>(dir < 0 ? '.up' : '.down');
        (same?.disabled ? row?.querySelector<HTMLButtonElement>('button:not(:disabled)') : same)?.focus();
      },
      { injector: this.injector },
    );
  }

  protected dropOn(targetId: string): void {
    const from = this.dragId();
    this.dragId.set(null);
    if (from) this.state.moveFav(from, targetId);
  }
}
