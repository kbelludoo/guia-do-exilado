import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { MACRO_ICONS, isMacroCommand, isVisitMacro, macroIcon } from './macro-icons';
import type { ChatMacro } from '../background/models';
import { HotkeyFieldComponent } from '../ui/hotkey-field.component';
import { IconComponent } from '../ui/icon.component';

const MAX = 9;
const REMOVE_CONFIRM_MS = 4000;
const READY = [
  { command: '/invite {last}', label: 'treq.macro.invite', icon: 'userPlus' },
  { command: '/tradewith {last}', label: 'treq.macro.trade', icon: 'swap' },
  { command: '/hideout {last}', label: 'treq.macro.hideout', icon: 'house' },
] as const;

@Component({
  selector: 'app-macros',
  imports: [TPipe, IconComponent, FormsModule, HotkeyFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './macros.component.html',
  styleUrls: ['../tools/tool-panels.scss', './macros.component.scss'],
})
export class MacrosComponent {
  protected cfg = inject(ConfigService);
  private i18n = inject(I18n);

  private readonly nameEl = viewChild<ElementRef<HTMLInputElement>>('nameEl');
  protected readonly items = computed(() => this.cfg.config().macros.items);
  protected readonly max = MAX;
  protected readonly icons = MACRO_ICONS;
  protected readonly isVisit = isVisitMacro;

  // Macro open in the editor: its id, 'new' or none.
  protected readonly editing = signal<string | null>(null);
  protected readonly position = computed(() => this.items().findIndex((m) => m.id === this.editing()));
  protected readonly draft = signal<ChatMacro>({ id: '', label: '', command: '/', desc: '' });
  // The macro as it was when the editor opened.
  private readonly original = signal('');
  protected readonly dirty = computed(() => JSON.stringify(this.draft()) !== this.original());
  protected readonly canSave = computed(() => this.dirty() && (this.editing() !== 'new' || this.items().length < MAX) && !!this.draft().label.trim() && isMacroCommand(this.draft().command));
  // First click on Remove asks; a second click within a few seconds deletes.
  protected readonly sureId = signal<string | null>(null);
  private sureTimer = 0;

  constructor() {
    // The editor opens on the first macro, once the saved ones are read.
    const first = effect(() => {
      if (!this.cfg.loaded()) return;
      first.destroy();
      untracked(() => this.openFirst());
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.sureTimer));
  }

  protected icon(m: Pick<ChatMacro, 'command' | 'icon'>): string {
    return macroIcon(m);
  }

  protected desc(m: ChatMacro): string {
    if (m.desc) return m.desc;
    const key = 'macros.d.' + m.command.trim().toLowerCase();
    const t = this.i18n.t(key);
    return t === key ? '' : t;
  }

  private save(items: ChatMacro[]): void {
    this.cfg.update((c) => ({ ...c, macros: { ...c.macros, items } }));
  }

  protected startNew(): void {
    if (this.items().length >= MAX || !this.mayLeave()) return;
    this.open('new', { id: crypto.randomUUID(), label: '', command: '/', desc: '' });
    setTimeout(() => this.nameEl()?.nativeElement.focus());
  }

  protected pick(m: ChatMacro): void {
    if (m.id !== this.editing() && this.mayLeave()) this.startEdit(m);
  }

  // Tools asks it too, when the player goes to another screen.
  mayLeave(): boolean {
    if (!this.editing() || !this.dirty()) return true;
    const saved = this.items().find((m) => m.id === this.editing());
    return confirm(this.i18n.t('macros.discardConfirm', { name: saved?.label || this.draft().label.trim() || this.i18n.t('macros.new') }));
  }

  private open(id: string, m: ChatMacro): void {
    this.draft.set(m);
    this.original.set(JSON.stringify(m));
    this.editing.set(id);
  }

  private openFirst(): void {
    const m = this.items()[0];
    if (m) this.startEdit(m);
    else this.editing.set(null);
  }

  protected cancel(): void {
    const m = this.items().find((x) => x.id === this.editing());
    if (m) this.startEdit(m);
    else this.openFirst();
  }

  private startEdit(m: ChatMacro): void {
    this.open(m.id, { ...m, desc: m.desc ?? this.desc(m) });
  }

  protected patch(field: 'label' | 'command' | 'desc' | 'icon', value: string): void {
    this.draft.update((d) => ({ ...d, [field]: value.slice(0, 256) }));
  }

  protected commit(): void {
    const d = this.draft();
    if (!this.canSave()) return;
    const desc = d.desc?.trim() || undefined;
    const base: ChatMacro = { ...d, label: d.label.trim(), command: d.command.trim(), desc: undefined };
    // The built-in text is not saved, so it keeps following the interface language.
    const clean: ChatMacro = { ...base, desc: desc && desc !== this.desc(base) ? desc : undefined };
    const list = this.items();
    this.save(this.editing() === 'new' ? [...list, clean] : list.map((m) => (m.id === clean.id ? clean : m)));
    this.startEdit(clean);
  }

  // Ready items for the player who whispered last; main swaps {last} for the name (nothing is sent before a whisper).
  protected readonly ready = READY;

  protected hasReady(command: string): boolean {
    return this.items().some((m) => m.command === command);
  }

  protected addReady(r: (typeof READY)[number]): void {
    if (this.items().length >= MAX || this.hasReady(r.command)) return;
    this.save([...this.items(), { id: crypto.randomUUID(), label: this.i18n.t(r.label), command: r.command }]);
  }

  protected remove(id: string): void {
    clearTimeout(this.sureTimer);
    if (this.sureId() !== id) {
      this.sureId.set(id);
      this.sureTimer = window.setTimeout(() => this.sureId.set(null), REMOVE_CONFIRM_MS);
      return;
    }
    this.sureId.set(null);
    this.save(this.items().filter((m) => m.id !== id));
    this.openFirst();
  }

  protected move(i: number, dir: -1 | 1): void {
    const items = [...this.items()];
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    this.save(items);
  }
}
