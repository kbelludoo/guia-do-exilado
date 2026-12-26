import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18n, TPipe } from '../i18n/i18n';
import { type NoteTemplate, type Note, ToolsService, noteTemplates } from '../tools/tools.service';
import { IconComponent } from '../ui/icon.component';
import { ClickOutsideDirective } from '../ui/click-outside.directive';

const REMOVE_CONFIRM_MS = 4000;
const NOTE_ICONS = ['target', 'shield', 'map', 'hammer', 'edit', 'gem', 'skull', 'swords', 'flame', 'star', 'book', 'bag'];

@Component({
  selector: 'app-notes',
  imports: [TPipe, FormsModule, IconComponent, ClickOutsideDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notes.component.html',
  styleUrls: ['../tools/tool-panels.scss', './notes.component.scss'],
})
export class NotesComponent {
  protected tools = inject(ToolsService);

  private readonly i18n = inject(I18n);
  protected readonly templates = computed(() => noteTemplates(this.i18n.lang()));
  protected readonly icons = NOTE_ICONS;
  protected readonly search = signal('');
  protected readonly selected = signal<string | null>(null);
  protected readonly menu = signal(false);
  protected readonly iconMenu = signal(false);
  // Task being typed, by note: opening another note does not carry it along.
  private readonly taskDrafts = signal<Record<string, string>>({});
  // First click on the trash asks; a second click within a few seconds deletes.
  protected readonly sureId = signal<string | null>(null);
  private sureTimer = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.sureTimer));
  }

  // The pinned ones come first.
  protected readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    const list = this.tools.notes().filter((n) => !q || this.titleOf(n).toLowerCase().includes(q) || n.text.toLowerCase().includes(q) || (n.tasks ?? []).some((t) => t.text.toLowerCase().includes(q)));
    return [...list.filter((n) => n.pinned), ...list.filter((n) => !n.pinned)];
  });

  protected readonly note = computed(() => this.tools.notes().find((n) => n.id === this.selected()) ?? this.tools.notes().find((n) => n.pinned) ?? this.tools.notes()[0] ?? null);

  protected togglePin(n: Note): void {
    // Keeps this note open: the default one is the pinned one.
    this.selected.set(n.id);
    this.tools.togglePin(n.id);
  }

  protected titleOf(n: Note): string {
    return n.title.trim() || n.text.trim().split('\n')[0].slice(0, 40);
  }

  protected iconOf(n: Note): string {
    return n.icon || 'edit';
  }

  protected done(n: Note): number {
    return (n.tasks ?? []).filter((t) => t.done).length;
  }

  protected pct(n: Note): number {
    const total = n.tasks?.length ?? 0;
    return total ? Math.round((this.done(n) / total) * 100) : 0;
  }

  protected create(tpl: NoteTemplate): void {
    this.selected.set(this.tools.addNote(tpl));
    this.menu.set(false);
  }

  protected remove(n: Note): void {
    clearTimeout(this.sureTimer);
    if (this.sureId() !== n.id) {
      this.sureId.set(n.id);
      this.sureTimer = window.setTimeout(() => this.sureId.set(null), REMOVE_CONFIRM_MS);
      return;
    }
    this.sureId.set(null);
    this.tools.removeNote(n.id);
    if (this.selected() === n.id) this.selected.set(null);
  }

  protected taskDraft(n: Note): string {
    return this.taskDrafts()[n.id] ?? '';
  }

  protected setTaskDraft(n: Note, text: string): void {
    this.taskDrafts.update((d) => ({ ...d, [n.id]: text }));
  }

  protected addTask(n: Note): void {
    this.tools.addTask(n.id, this.taskDraft(n));
    this.setTaskDraft(n, '');
  }

  protected pickIcon(n: Note, icon: string): void {
    this.tools.updateNote(n.id, { icon });
    this.iconMenu.set(false);
  }

  protected value(ev: Event): string {
    return (ev.target as HTMLInputElement | HTMLTextAreaElement).value;
  }
}
