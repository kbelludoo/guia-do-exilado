import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import type { WidgetKind } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { ProgressRingComponent } from '../ui/progress-ring.component';
import { WidgetBase } from '../tools/widget-base';
import { noteLine } from './note-line';

@Component({
  selector: 'app-widget-note',
  imports: [TPipe, IconComponent, ProgressRingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (n of notes(); track n.id) {
      <div class="cap note" [class.open]="n.open || openId() === n.id" [class.all]="n.line.done" (mouseenter)="enter(n.id, $event)" (mouseleave)="leave()">
        <div class="top" [title]="'widget.drag' | t">
          <span class="ring">
            <app-progress-ring [value]="n.share" />
            @if (n.line.done) {
              <app-icon name="check" [size]="19" [stroke]="2.2" />
            } @else if (n.tasks.length) {
              <b class="count">{{ n.count }}/{{ n.tasks.length }}</b>
            } @else {
              <app-icon [name]="n.icon" [size]="18" [stroke]="1.8" />
            }
          </span>
          @if (n.open || openId() === n.id) {
            <b class="name">{{ n.title || ('tools.untitled' | t) }}</b>
            <span class="acts">
              <button [class.on]="n.open" (click)="cmd({ type: 'note-open', id: n.id })" [title]="(n.open ? 'widget.letClose' : 'widget.keepOpen') | t" [attr.aria-pressed]="n.open">
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                  <path d="M9.5 1.5l5 5-1.4 1.4-1-.3-2.6 2.6.3 2.2-1.2 1.2-2.7-2.7L2 14.2 1.8 14l3.3-3.4L2.4 7.9l1.2-1.2 2.2.3 2.6-2.6-.3-1z" fill="currentColor" />
                </svg>
              </button>
              <button class="x" (click)="cmd({ type: 'note-unpin', id: n.id })" [title]="'widget.unpin' | t">×</button>
            </span>
          } @else {
            <span class="info">
              <span class="sub">{{ n.title || ('tools.untitled' | t) }}</span>
              <span class="next">{{ n.line.done ? ('widget.allDone' | t) : n.line.text }}</span>
            </span>
          }
        </div>
        @if (n.open || openId() === n.id) {
          @if (n.text) {
            <p class="text scroll">{{ n.text }}</p>
          }
          @if (n.tasks.length) {
            <ul class="tasks scroll">
              @for (t of n.tasks; track t.id) {
                <li [class.done]="t.done">
                  <button class="chk" (click)="cmd({ type: 'note-task', id: n.id, taskId: t.id })" [attr.aria-label]="t.text" [attr.aria-pressed]="t.done">
                    @if (t.done) {
                      <app-icon name="check" [size]="12" [stroke]="2.8" />
                    }
                  </button>
                  <span>{{ t.text }}</span>
                </li>
              }
            </ul>
          }
        }
      </div>
    }
  `,
  styleUrl: '../tools/capsule.scss',
})
export class WidgetNoteComponent extends WidgetBase {
  protected readonly kind: WidgetKind = 'note';

  protected readonly notes = computed(() =>
    (this.snap()?.notes ?? []).map((n) => {
      const count = n.tasks.filter((t) => t.done).length;
      return { ...n, count, share: n.tasks.length ? count / n.tasks.length : 0, line: noteLine(n) };
    }),
  );
}
