import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal } from '@angular/core';
import { bridge, type QuickRegexItem } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';

@Component({
  selector: 'app-quick-regex',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['../ui/overlay-menu.scss'],
  styles: ':host { display: block; padding: 3px; user-select: none; }',
  templateUrl: './quick-regex.component.html',
})
export class QuickRegexComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private cfg = inject(ConfigService);

  protected readonly items = signal<QuickRegexItem[]>([]);
  protected readonly sel = signal(0);
  protected readonly sub = signal<QuickRegexItem | null>(null);
  protected readonly key = computed(() => this.cfg.config().hotkeys.regexMenu || '');
  private subs: (() => void)[] = [];
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.subs.push(
      bridge.regex.onShow((p) => {
        this.items.set(p.items);
        this.sub.set(null);
        const last = p.last ? p.items.findIndex((x) => x.id === p.last) : -1;
        this.sel.set(last >= 0 ? last : 0);
      }),
      bridge.regex.onKey((k) => this.onKey(k)),
    );
  }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement as HTMLElement;
    this.ro = new ResizeObserver(() => {
      const menu = el.querySelector('.menu') as HTMLElement | null;
      if (menu) bridge.regex.size(Math.ceil(menu.getBoundingClientRect().height) + 6);
    });
    this.ro.observe(el);
  }

  ngOnDestroy(): void {
    this.subs.forEach((u) => u());
    this.ro?.disconnect();
  }

  protected rows = computed(() => {
    const s = this.sub();
    return s ? s.variants.map((v, i) => ({ id: s.id + ':' + i, name: v, variant: i })) : this.items().map((it, i) => ({ id: it.id, name: it.name, variant: i }));
  });

  protected onKey(k: string): void {
    const n = this.rows().length;
    if (!n) return;
    if (k === 'Up') this.sel.update((i) => (i - 1 + n) % n);
    else if (k === 'Down') this.sel.update((i) => (i + 1) % n);
    else if (k === 'Return') this.choose(this.sel());
    else if (/^[1-9]$/.test(k) && Number(k) <= n) this.choose(Number(k) - 1);
  }

  protected choose(i: number): void {
    const s = this.sub();
    if (s) {
      bridge.regex.pick(s.id, i);
      return;
    }
    const it = this.items()[i];
    if (!it) return;
    if (it.variants.length > 1) {
      this.sub.set(it);
      this.sel.set(0);
    } else bridge.regex.pick(it.id, 0);
  }

  protected short(text: string): string {
    return text.length > 40 ? text.slice(0, 39) + '…' : text;
  }
}
