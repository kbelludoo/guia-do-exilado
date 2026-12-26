import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import type { WidgetKind } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { ProgressRingComponent } from '../ui/progress-ring.component';
import { WidgetBase } from '../tools/widget-base';

@Component({
  selector: 'app-widget-alarm',
  imports: [TPipe, IconComponent, ProgressRingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (a of snap()?.alarms; track a.id) {
      @if (a.state === 'ringing') {
        <div class="cap ringing" [title]="'widget.drag' | t">
          <span class="ring"><app-progress-ring [value]="1" /><app-icon name="bell" [size]="19" [stroke]="1.9" /></span>
          <span class="info">
            <b class="name">{{ a.label }}</b>
            <span class="sub">{{ a.detail }}</span>
          </span>
          <button class="wide" (click)="cmd({ type: 'alarm-snooze', id: a.id })">{{ 'widget.snooze' | t }}</button>
          <button class="wide pri" (click)="cmd({ type: 'alarm-remove', id: a.id })">{{ 'widget.dismiss' | t }}</button>
        </div>
      } @else {
        <div class="cap" [class.paused]="a.state === 'paused'" (mouseenter)="enter(a.id, $event)" (mouseleave)="leave()">
          <span class="ring" [title]="'widget.drag' | t">
            <app-progress-ring [value]="a.at ? 0 : a.pct / 100" [tip]="a.state === 'running'" />
            <app-icon [name]="a.state === 'paused' ? 'pause' : a.at ? 'clock' : 'hourglass'" [size]="18" [stroke]="1.9" />
          </span>
          <span class="info">
            <strong class="time">{{ a.time }}</strong>
            <span class="sub">{{ a.label }}</span>
          </span>
          @if (openId() === a.id) {
            <span class="acts">
              @if (!a.at) {
                @if (a.state === 'running') {
                  <button (click)="cmd({ type: 'alarm-pause', id: a.id })" [title]="'tools.pause' | t"><app-icon name="pause" [size]="14" [stroke]="2" /></button>
                } @else {
                  <button (click)="cmd({ type: 'alarm-resume', id: a.id })" [title]="'tools.resume' | t"><app-icon name="play" [size]="14" [stroke]="2" /></button>
                }
                <button (click)="cmd({ type: 'alarm-restart', id: a.id })" [title]="'tools.restart' | t"><app-icon name="undo" [size]="14" [stroke]="2" /></button>
              }
              <button (click)="cmd({ type: 'alarm-remove', id: a.id })" [title]="'tools.remove' | t"><app-icon name="trash" [size]="14" [stroke]="2" /></button>
              <button class="x" (click)="cmd({ type: 'alarm-close' })" [title]="'widget.hideAlarms' | t">×</button>
            </span>
          }
        </div>
      }
    }
  `,
  styleUrl: '../tools/capsule.scss',
})
export class WidgetAlarmComponent extends WidgetBase {
  protected readonly kind: WidgetKind = 'alarm';
}
