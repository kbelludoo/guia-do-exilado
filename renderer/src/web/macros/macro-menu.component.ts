import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { isVisitMacro } from './macro-icons';

@Component({
  selector: 'app-macro-menu',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['../ui/overlay-menu.scss'],
  styles: ':host { display: block; padding: 3px; user-select: none; }',
  template: `
    <div class="menu">
      <div class="head">
        <span class="t">{{ 'macros.menuTitle' | t }}</span>
        @if (key()) {
          <kbd>{{ key() }}</kbd>
        }
      </div>
      <div class="rows">
        @for (m of items(); track $index; let i = $index) {
          <button class="row" [class.on]="sel() === i" (mouseenter)="sel.set(i)" (click)="run(i)">
            <span class="num">{{ i + 1 }}</span>
            <span class="name" [class.visit]="isVisit(m.command)">
              @if (isVisit(m.command)) {
                <app-icon name="house" [size]="15" />
              }
              {{ m.label || m.command }}
            </span>
            <span class="right">{{ m.command }}</span>
          </button>
        }
      </div>
      <div class="foot"><span>{{ 'macros.hintSelect' | t }}</span><span>{{ 'macros.hintClose' | t }}</span></div>
    </div>
  `,
})
export class MacroMenuComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private cfg = inject(ConfigService);
  protected readonly items = signal<{ label: string; command: string }[]>([]);
  protected readonly sel = signal(0);
  protected readonly isVisit = isVisitMacro;
  protected readonly key = computed(() => this.cfg.config().hotkeys.macroMenu || '');
  private unsub: (() => void) | null = null;
  private ro: ResizeObserver | null = null;

  constructor() {
    document.body.classList.add('hud-mode');
    this.unsub = bridge.macros.onShow((items) => {
      this.items.set(items);
      this.sel.set(0);
    });
  }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement as HTMLElement;
    this.ro = new ResizeObserver(() => {
      const menu = el.querySelector('.menu') as HTMLElement | null;
      if (menu) bridge.macros.size(Math.ceil(menu.getBoundingClientRect().height) + 6);
    });
    this.ro.observe(el);
  }

  ngOnDestroy(): void {
    this.unsub?.();
    this.ro?.disconnect();
  }

  protected run(i: number): void {
    bridge.macros.run(i);
  }
}
