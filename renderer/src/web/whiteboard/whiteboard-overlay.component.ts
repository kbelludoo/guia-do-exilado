import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { bridge, type WhiteboardKey, type WhiteboardPrefs } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { keyLabel } from '../ui/key-label';
import {
  WB_COLORS,
  WB_TOOLS,
  WB_WIDTHS,
  BAR_MARGIN,
  barLeft,
  addShape,
  canRedo,
  canUndo,
  clearBoard,
  emptyBoard,
  eraseShape,
  isWbColor,
  nearestWidth,
  redo,
  undo,
  type WbShape,
  type WbTool,
} from './whiteboard-board';
import { appendPoint, boardSvg, hitShape, shapePath, toFraction, type WbSize } from './whiteboard-shapes';

type Pos = { x: number; y: number };

// A config broadcast this recent still carries the toolbar's previous state (main saves after a short pause).
const LOCAL_WINS_MS = 600;
// A press with less movement than this (page px) leaves no arrow, rectangle or ellipse.
const MIN_SHAPE_PX = 3;
const STATUS_MS = 2600;
const DEFAULT_TOP = 12;
// Less movement than this on the medal is a click.
const CLICK_PX = 5;
// CSS zoom of the toolbar: the sample in the medal is as thick as the line on screen.
const BAR_ZOOM = 1.3;

// Tool icons (24 px box, stroke only).
const TOOL_ICONS: Record<WbTool, string> = {
  pen: 'M4 20l4-1L19 8a2.1 2.1 0 0 0-3-3L5 16zM14 7l3 3',
  arrow: 'M5 19L19 5M10 5h9v9',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 18c4.4 0 8-2.7 8-6s-3.6-6-8-6-8 2.7-8 6 3.6 6 8 6z',
  erase: 'M8 20h12M5 15l8-8 5 5-6 6H8zM10 10l5 5',
};

// What the medal shows for each tool (60x38 box).
const SAMPLES: Record<WbTool, string> = {
  pen: 'M8 29C17 7 25 7 28 19S39 33 52 10',
  arrow: 'M12 32L46 7M31 7h15v14',
  rect: 'M13 7h34v24H13z',
  ellipse: 'M30 32c10 0 18-5.8 18-13S40 6 30 6 12 11.8 12 19s8 13 18 13z',
  erase: 'M22 34h20M16 26L31 7l11 9-13 18h-7zM24 16l11 9',
};

// Drawing over the game in SVG (the OBS copy replays the page DOM, not a canvas). Nothing is read from the screen.
@Component({
  selector: 'app-whiteboard',
  imports: [BusyDirective, TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './whiteboard-overlay.component.html',
  styleUrl: './whiteboard-overlay.component.scss',
})
export class WhiteboardOverlayComponent implements AfterViewInit, OnDestroy {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);

  protected readonly tools = WB_TOOLS;
  protected readonly colors = WB_COLORS;
  protected readonly icons = TOOL_ICONS;
  protected readonly widths = WB_WIDTHS;
  protected readonly samples = SAMPLES;

  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly medal = viewChild.required<ElementRef<HTMLElement>>('medal');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');

  protected readonly board = signal(emptyBoard());
  private readonly draft = signal<WbShape | null>(null);
  protected readonly tool = signal<WbTool>('pen');
  protected readonly color = signal<string>(WB_COLORS[0]);
  protected readonly width = signal<number>(WB_WIDTHS[1]);
  protected readonly play = signal(false);
  protected readonly collapsed = signal(false);
  protected readonly dragging = signal(false);
  // Fraction of the free room; null = top centre.
  private readonly barPos = signal<Pos | null>(null);
  private readonly barSize = signal({ w: 0, h: 0 });
  private readonly size = signal<WbSize>({ w: window.innerWidth, h: window.innerHeight });
  private readonly status = signal<'' | 'saved' | 'failed'>('');
  private readonly savedName = signal('');
  protected readonly saving = signal(false);

  private nextId = 1;
  private erasing = false;
  private eraseStarted = false;
  private drag: { px: number; py: number; left: number; top: number } | null = null;
  private dragged = false;
  private localAt = 0;
  private statusTimer = 0;
  private rectsRaf = 0;
  private ro: ResizeObserver | null = null;
  private subs: (() => void)[] = [];
  private readonly pathCache = new WeakMap<WbShape, { key: string; d: string }>();

  protected readonly viewBox = computed(() => `0 0 ${this.size().w} ${this.size().h}`);
  protected readonly paths = computed(() => {
    const s = this.size();
    return this.board().shapes.map((sh) => ({ id: sh.id, d: this.cachedPath(sh, s), color: sh.color, width: sh.width }));
  });
  protected readonly draftPath = computed(() => {
    const d = this.draft();
    return d ? { d: shapePath(d, this.size()), color: d.color, width: d.width } : null;
  });
  protected readonly canUndo = computed(() => canUndo(this.board()));
  protected readonly canRedo = computed(() => canRedo(this.board()));
  protected readonly empty = computed(() => this.board().shapes.length === 0);

  protected readonly barStyle = computed(() => {
    const pos = this.barPos();
    const { w, h } = this.size();
    const b = this.barSize();
    const top = pos ? BAR_MARGIN + pos.y * Math.max(0, h - b.h - BAR_MARGIN * 2) : DEFAULT_TOP;
    return { left: barLeft(pos ? pos.x : null, w, b.w) + 'px', top: Math.round(top) + 'px' };
  });

  protected readonly closeTitle = computed(() => {
    const key = keyLabel(this.cfg.config().hotkeys.whiteboard);
    return key ? this.i18n.t('wb.close', { key }) : this.i18n.t('wb.closeNoKey');
  });

  protected readonly medalTitle = computed(() => (this.play() ? 'wb.mode.draw' : this.collapsed() ? 'wb.expand' : 'wb.collapse'));
  // The eraser has no thickness.
  protected readonly sampleWidth = computed(() => (this.tool() === 'erase' ? 2.5 : this.width() / BAR_ZOOM));

  protected readonly statusText = computed(() => {
    const st = this.status();
    if (st === 'saved') return this.i18n.t('wb.saved', { name: this.savedName() });
    if (st === 'failed') return this.i18n.t('wb.saveFailed');
    return '';
  });

  constructor() {
    document.body.classList.add('hud-mode');
    this.subs.push(
      bridge.whiteboard.onShow((m) => this.setPlayLocal(m?.play === true)),
      bridge.whiteboard.onMode((m) => this.setPlayLocal(m?.play === true)),
      bridge.whiteboard.onKey((k) => this.onKey(k)),
    );
    effect(() => {
      const c = this.cfg.config().whiteboard;
      untracked(() => this.adoptConfig(c));
    });
    effect(() => {
      this.barStyle();
      this.play();
      this.collapsed();
      untracked(() => this.sendRects());
    });
    window.addEventListener('resize', this.onResize);
  }

  ngAfterViewInit(): void {
    this.ro = new ResizeObserver(() => {
      const r = this.bar().nativeElement.getBoundingClientRect();
      this.barSize.set({ w: r.width, h: r.height });
      this.sendRects();
    });
    this.ro.observe(this.bar().nativeElement);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
    window.removeEventListener('resize', this.onResize);
    cancelAnimationFrame(this.rectsRaf);
    clearTimeout(this.statusTimer);
  }

  private readonly onResize = () => {
    this.size.set({ w: window.innerWidth, h: window.innerHeight });
    this.sendRects();
  };

  private cachedPath(sh: WbShape, s: WbSize): string {
    const key = `${s.w}x${s.h}`;
    const hit = this.pathCache.get(sh);
    if (hit && hit.key === key) return hit.d;
    const d = shapePath(sh, s);
    this.pathCache.set(sh, { key, d });
    return d;
  }

  private adoptConfig(c: { color?: string; width?: number; medalAt?: Pos | null; collapsed?: boolean } | undefined): void {
    if (!c || Date.now() - this.localAt < LOCAL_WINS_MS || this.drag) return;
    if (isWbColor(c.color)) this.color.set(c.color.toLowerCase());
    if (c.width !== undefined) this.width.set(nearestWidth(c.width));
    this.barPos.set(c.medalAt && Number.isFinite(c.medalAt.x) && Number.isFinite(c.medalAt.y) ? { x: c.medalAt.x, y: c.medalAt.y } : null);
    this.collapsed.set(c.collapsed === true);
  }

  private savePrefs(p: WhiteboardPrefs): void {
    this.localAt = Date.now();
    bridge.whiteboard.savePrefs(p);
  }

  private setPlayLocal(play: boolean): void {
    this.play.set(play);
    this.draft.set(null);
    this.erasing = false;
  }

  private onKey(k: WhiteboardKey): void {
    if (this.play()) return;
    if (k === 'undo') this.undo();
    else if (k === 'redo') this.redo();
  }

  // --- toolbar ---

  protected pickTool(t: WbTool): void {
    this.tool.set(t);
  }

  protected pickColor(c: string): void {
    this.color.set(c);
    if (this.tool() === 'erase') this.tool.set('pen');
    this.savePrefs({ color: c });
  }

  protected pickWidth(w: number): void {
    this.width.set(w);
    if (this.tool() === 'erase') this.tool.set('pen');
    this.savePrefs({ width: w });
  }

  protected undo(): void {
    this.board.update(undo);
  }

  protected redo(): void {
    this.board.update(redo);
  }

  protected clear(): void {
    this.board.update(clearBoard);
  }

  protected toggleMode(): void {
    const next = !this.play();
    this.setPlayLocal(next);
    bridge.whiteboard.setMode(next);
  }

  protected medalClick(): void {
    if (this.dragged) return;
    if (this.play()) this.toggleMode();
    else this.toggleCollapsed();
  }

  private toggleCollapsed(): void {
    this.collapsed.update((v) => !v);
    this.savePrefs({ collapsed: this.collapsed() });
  }

  protected close(): void {
    bridge.whiteboard.close();
  }

  protected async save(): Promise<void> {
    if (this.saving() || this.empty()) return;
    this.saving.set(true);
    try {
      const url = await this.renderPng();
      const res = await bridge.whiteboard.savePng(url);
      this.showStatus(res?.ok ? 'saved' : 'failed', res?.name ?? '');
    } catch {
      this.showStatus('failed', '');
    } finally {
      this.saving.set(false);
    }
  }

  // Only the drawing, on a transparent background (the game itself is never captured).
  private async renderPng(): Promise<string> {
    const s = this.size();
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(boardSvg(this.board().shapes, s));
    await img.decode();
    const dpr = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(s.w * dpr));
    canvas.height = Math.max(1, Math.round(s.h * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  }

  private showStatus(st: 'saved' | 'failed', name: string): void {
    this.savedName.set(name);
    this.status.set(st);
    clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => this.status.set(''), STATUS_MS);
  }

  // --- toolbar drag ---

  protected dragStart(ev: PointerEvent): void {
    this.dragged = false;
    const button = (ev.target as Element).closest('button');
    if (ev.button !== 0 || (button && button !== this.medal().nativeElement)) return;
    const r = this.bar().nativeElement.getBoundingClientRect();
    this.drag = { px: ev.clientX, py: ev.clientY, left: r.left, top: r.top };
    // On the pressed part, not the bar, so the medal still gets its click.
    (button ? this.medal() : this.panel()).nativeElement.setPointerCapture(ev.pointerId);
  }

  protected dragMove(ev: PointerEvent): void {
    if (!this.drag) return;
    // A release the page did not see also ends the drag.
    if ((ev.buttons & 1) === 0) return this.dragEnd();
    if (!this.dragged && Math.hypot(ev.clientX - this.drag.px, ev.clientY - this.drag.py) < CLICK_PX) return;
    this.dragged = true;
    this.dragging.set(true);
    const { w, h } = this.size();
    const b = this.barSize();
    const roomY = Math.max(1, h - b.h - BAR_MARGIN * 2);
    const left = Math.min(this.drag.left + ev.clientX - this.drag.px, w - b.w - BAR_MARGIN) - BAR_MARGIN;
    const top = this.drag.top + ev.clientY - this.drag.py - BAR_MARGIN;
    this.barPos.set({ x: Math.max(0, Math.min(1, left / Math.max(1, w - BAR_MARGIN * 2))), y: Math.max(0, Math.min(1, top / roomY)) });
  }

  protected dragEnd(): void {
    if (!this.drag) return;
    this.drag = null;
    this.dragging.set(false);
    const pos = this.barPos();
    if (pos && this.dragged) this.savePrefs({ medalAt: { x: Math.round(pos.x * 1000) / 1000, y: Math.round(pos.y * 1000) / 1000 } });
  }

  // --- drawing ---

  protected down(ev: PointerEvent): void {
    if (this.play() || ev.button !== 0) return;
    (ev.currentTarget as Element).setPointerCapture(ev.pointerId);
    const s = this.size();
    if (this.tool() === 'erase') {
      this.erasing = true;
      this.eraseStarted = false;
      this.eraseAt(ev.clientX, ev.clientY);
      return;
    }
    const p = toFraction(ev.clientX, ev.clientY, s);
    const kind = this.tool() as WbShape['kind'];
    this.draft.set({ id: this.nextId++, kind, color: this.color(), width: this.width(), points: kind === 'pen' ? [p] : [p, p] });
  }

  protected move(ev: PointerEvent): void {
    if (this.erasing) return this.eraseAt(ev.clientX, ev.clientY);
    const d = this.draft();
    if (!d) return;
    const s = this.size();
    const p = toFraction(ev.clientX, ev.clientY, s);
    const points = d.kind === 'pen' ? appendPoint(d.points, p, s) : [d.points[0], p];
    if (points !== d.points) this.draft.set({ ...d, points });
  }

  protected up(): void {
    this.erasing = false;
    const d = this.draft();
    this.draft.set(null);
    if (!d || !this.worthKeeping(d)) return;
    this.board.update((b) => addShape(b, d));
  }

  private worthKeeping(d: WbShape): boolean {
    if (d.kind === 'pen') return d.points.length > 0;
    const { w, h } = this.size();
    const [a, b] = [d.points[0], d.points[d.points.length - 1]];
    return Math.hypot((b[0] - a[0]) * w, (b[1] - a[1]) * h) >= MIN_SHAPE_PX;
  }

  // One eraser drag undoes as one step.
  private eraseAt(x: number, y: number): void {
    const id = hitShape(this.board().shapes, x, y, this.size());
    if (id === null) return;
    this.board.update((b) => eraseShape(b, id, this.eraseStarted));
    this.eraseStarted = true;
  }

  private sendRects(): void {
    cancelAnimationFrame(this.rectsRaf);
    this.rectsRaf = requestAnimationFrame(() => {
      const boxes = [this.medal(), this.panel()].map((el) => el.nativeElement.getBoundingClientRect());
      bridge.whiteboard.setRects(boxes.map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height })));
    });
  }
}
