import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { ConfigService } from '../background/config.service';
import type { SavedString } from '../background/models';
import { COPY_NOTE_MS } from '../background/trade-regex-copy';
import { I18n, TPipe } from '../i18n/i18n';
import { ClickOutsideDirective } from '../ui/click-outside.directive';
import { IconComponent } from '../ui/icon.component';
import { type MenuPos, NO_MENU_POS, menuLeft, menuPosFor } from '../ui/menu-pos';
import type { ModLang } from './mod-regex';
import { ModRegexStore, selectionFromSaved } from './mod-regex.store';
import { ModTradeService } from './mod-trade.service';
import { CLASS_ICON, CLASS_ITEM } from './regex';
import { RegexItemPicComponent } from './regex-item-pic.component';
import { GROUP_LABEL, LIB_GROUPS, LIB_GROUP_ICON, type LibCard, type LibChip, libCard, shortLine } from './regex-library-cards';
import { type LibDialog, RegexLibraryDialogComponent } from './regex-library-dialog.component';
import { placeBoxes, splitRows } from './regex-library-layout';
import { RegexState } from './regex.state';

const COPIED_MS = 1500;
// Narrowest column (rem) where a common name still fits beside the buttons, and the gap between columns (px).
const COL_REM = 20.5;
const COL_GAP = 12;
const TOOLS_MENU = 'tools';

interface TradeNote {
  id: string;
  ok: boolean;
  lines: string[];
}

type ReadyEntry = ReturnType<RegexState['libAll']>[number];

// One line of the screen: a saved search (card) or a ready-made one (ready).
interface LibRow {
  id: string;
  name: string;
  item: string;
  icon: string;
  variants: string[];
  chips: LibChip[];
  desc: string;
  card: LibCard | null;
  ready: ReadyEntry | null;
}

const remPx = (): number => parseFloat(getComputedStyle(document.documentElement).fontSize || '16');
const colsFor = (width: number): number => Math.max(1, Math.floor((width + COL_GAP) / (COL_REM * remPx() + COL_GAP)));

@Component({
  selector: 'app-regex-library',
  imports: [NgTemplateOutlet, TPipe, IconComponent, ClickOutsideDirective, RegexItemPicComponent, RegexLibraryDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-library.component.html',
  styleUrls: ['./regex-common.scss', './regex-library.component.scss'],
})
export class RegexLibraryComponent {
  private readonly cfg = inject(ConfigService);
  private readonly i18n = inject(I18n);
  private readonly store = inject(ModRegexStore);
  private readonly tradeSvc = inject(ModTradeService);
  protected readonly state = inject(RegexState);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly board = viewChild.required<ElementRef<HTMLElement>>('board');
  private readonly renameInput = viewChild<ElementRef<HTMLInputElement>>('renameInput');
  // Where focus goes back when the dialog closes.
  private opener: HTMLElement | null = null;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const watch = new ResizeObserver(([e]) => this.cols.set(colsFor(e.contentRect.width)));
    afterNextRender(() => watch.observe(this.board().nativeElement));
    inject(DestroyRef).onDestroy(() => {
      watch.disconnect();
      clearTimeout(this.noteTimer);
      clearTimeout(this.copiedTimer);
    });
  }

  protected readonly toolsMenu = TOOLS_MENU;
  protected readonly query = signal('');
  protected readonly openId = signal<string | null>(null);
  protected readonly copied = signal<string | null>(null);
  protected readonly menuFor = signal<string | null>(null);
  protected readonly menuPos = signal<MenuPos>(NO_MENU_POS);
  protected readonly renaming = signal<string | null>(null);
  protected readonly dialog = signal<LibDialog | null>(null);
  protected readonly tradeBusy = signal<string | null>(null);
  protected readonly tradeNote = signal<TradeNote | null>(null);
  private readonly cols = signal(colsFor(window.innerWidth * 0.9));

  protected readonly hasAny = computed(() => this.cfg.config().regex.saved.length > 0);
  private readonly lang = computed<ModLang>(() => (this.cfg.config().ui?.gameNames === 'pt' ? 'pt' : 'en'));
  private readonly q = computed(() => this.query().trim().toLowerCase());

  private readonly rows = computed<LibRow[]>(() => {
    const q = this.q();
    const deps = { lang: this.lang(), t: (k: string, p?: Record<string, string | number>) => this.i18n.t(k, p), data: (id: string) => this.store.data(id), selOf: (s: SavedString) => this.state.selOf(s) };
    return this.cfg
      .config()
      .regex.saved.filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.variants.some((v) => v.toLowerCase().includes(q)))
      .map((s) => {
        const card = libCard(s, deps);
        return { id: s.id, name: s.name, item: card.item, icon: card.icon, variants: s.variants.filter(Boolean), chips: card.chips, desc: '', card, ready: null };
      });
  });

  // The player's searches, one box per category; an empty category does not show.
  protected readonly boxes = computed(() => {
    const all = this.rows();
    const byId = new Map(LIB_GROUPS.map((id) => [id as string, { id, label: GROUP_LABEL[id], icon: LIB_GROUP_ICON[id], rows: all.filter((r) => r.card?.group === id) }]));
    const sizes = [...byId.values()].filter((g) => g.rows.length).map((g) => ({ id: g.id, rows: g.rows.length }));
    return placeBoxes(sizes, this.cols()).map((c) => ({
      span: c.span,
      groups: c.ids.flatMap((id) => {
        const g = byId.get(id);
        return g ? [{ ...g, parts: splitRows(g.rows, c.span) }] : [];
      }),
    }));
  });

  // Ready-made vendor searches, under the player's own ones.
  protected readonly ready = computed(() => {
    const q = this.q();
    const rows = this.state
      .libAll()
      .filter((e) => !q || e.name.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q) || e.text.toLowerCase().includes(q))
      .map((e): LibRow => {
        const cls = e.sel.classes?.[0] ?? '';
        return { id: e.id, name: e.name, item: CLASS_ITEM[cls] ?? '', icon: CLASS_ICON[cls] || e.icon, variants: [e.text], chips: [], desc: e.desc, card: null, ready: e };
      });
    return { count: rows.length, parts: splitRows(rows, this.cols()) };
  });

  protected toggleDetails(id: string): void {
    this.openId.update((cur) => (cur === id ? null : id));
  }

  protected async copy(r: LibRow, text = r.variants[0]): Promise<void> {
    if (!text || !(await this.state.copy(text))) return;
    this.copied.set(r.id);
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => this.copied.set(null), COPIED_MS);
  }

  protected edit(r: LibRow): void {
    if (r.ready) this.state.customize(r.ready.sel);
    else if (r.card?.editable) this.state.customizeSaved(r.card.s);
    else if (r.card) this.openDialog({ mode: 'text', item: r.card.s });
  }

  protected saveReady(e: ReadyEntry): void {
    this.menuFor.set(null);
    this.state.saveLibrary(e);
  }

  protected async trade(c: LibCard): Promise<void> {
    if (!c.trade || this.tradeBusy()) return;
    this.tradeBusy.set(c.s.id);
    let note: TradeNote;
    try {
      const r = await this.tradeSvc.open(c.trade.kind, selectionFromSaved(c.trade.sel));
      const lines = [r.ok ? this.i18n.t('mp.t.opened', { league: r.league ?? '' }) : this.tradeSvc.errorText(r.error)];
      if (r.copy) lines.push(this.i18n.t(r.copy.key));
      if (r.skipped.length) lines.push(this.i18n.t('tt.skipped', { names: r.skipped.map(shortLine).join(', ') }));
      note = { id: c.s.id, ok: r.ok, lines };
    } catch {
      note = { id: c.s.id, ok: false, lines: [this.tradeSvc.errorText(undefined)] };
    } finally {
      this.tradeBusy.set(null);
    }
    this.tradeNote.set(note);
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => this.tradeNote.set(null), COPY_NOTE_MS);
  }

  protected toggleMenu(id: string, ev: MouseEvent): void {
    if (this.menuFor() === id) return this.menuFor.set(null);
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.menuPos.set(menuPosFor(r));
    this.menuFor.set(id);
    // The real width is known only after it shows: keep it inside the window.
    afterNextRender(
      () => {
        const menu = this.host.nativeElement.querySelector<HTMLElement>('.menu');
        if (menu) this.menuPos.update((p) => ({ ...p, left: menuLeft(r, menu.offsetWidth) }));
      },
      { injector: this.injector },
    );
  }

  // Esc closes the menu and gives the focus back to its button.
  protected closeMenuByKey(wrap: HTMLElement): void {
    if (!this.menuFor()) return;
    this.menuFor.set(null);
    wrap.querySelector<HTMLElement>('button.more')?.focus();
  }

  @HostListener('window:resize')
  protected closeMenu(): void {
    if (this.menuFor()) this.menuFor.set(null);
  }

  protected startRename(id: string): void {
    this.menuFor.set(null);
    this.renaming.set(id);
    afterNextRender(
      () => {
        const el = this.renameInput()?.nativeElement;
        el?.focus();
        el?.select();
      },
      { injector: this.injector },
    );
  }

  protected rename(id: string, name: string): void {
    // Esc (or Enter) already closed the field: the blur that follows must not save it again.
    if (this.renaming() !== id) return;
    this.state.rename(id, name);
    this.renaming.set(null);
  }

  protected duplicate(id: string): void {
    this.menuFor.set(null);
    this.state.duplicate(id);
  }

  protected remove(id: string): void {
    this.menuFor.set(null);
    this.state.deleteSaved(id);
  }

  protected exportAll(): void {
    this.menuFor.set(null);
    void this.state.exportCollection();
  }

  protected openDialog(d: LibDialog): void {
    // An item of the menu goes away with the menu, so its button gets the focus back.
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.opener = active?.closest('.more-wrap')?.querySelector<HTMLElement>('button.more') ?? active;
    this.menuFor.set(null);
    this.dialog.set(d);
  }

  protected closeDialog(): void {
    this.dialog.set(null);
    const back = this.opener;
    this.opener = null;
    // The page is inert until the dialog leaves the screen, and an inert button takes no focus.
    afterNextRender(() => back?.isConnected && back.focus(), { injector: this.injector });
  }
}
