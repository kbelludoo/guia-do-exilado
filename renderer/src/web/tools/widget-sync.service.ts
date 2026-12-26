import { Injectable, computed, effect, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { I18n } from '../i18n/i18n';
import type { WidgetSnapshot } from '../background/models';
import { ToolsService, clock, hhmm } from './tools.service';

// The main window owns the alarms and notes; this publishes what the overlays show and runs their buttons.
@Injectable({ providedIn: 'root' })
export class WidgetSyncService {
  private tools = inject(ToolsService);
  private i18n = inject(I18n);

  // Only changes when the text changes (the clock ticks 4x per second).
  private readonly snapshot = computed<WidgetSnapshot>(
    () => ({
      alarmOverlay: this.tools.overlay() && !this.tools.overlayClosed(),
      alarms: this.tools.alarms().map((a) => {
        const left = this.tools.leftOf(a);
        return {
          id: a.id,
          label: a.label || clock(a.total),
          time: a.state === 'ringing' ? this.i18n.t('tools.done') : a.at && a.endsAt !== null ? hhmm(a.endsAt) : clock(left),
          state: a.state,
          pct: Math.round(this.tools.pctOf(a)),
          at: !!a.at,
          detail: a.state !== 'ringing' ? '' : this.tools.ringDetail(a),
        };
      }),
      notes: this.tools
        .notes()
        .filter((n) => n.pinned)
        .map((n) => ({ id: n.id, title: n.title.trim(), text: n.text, icon: n.icon || 'edit', open: !!n.open, tasks: n.tasks ?? [] })),
    }),
    { equal: (x, y) => JSON.stringify(x) === JSON.stringify(y) },
  );

  constructor() {
    effect(() => bridge.widgets.sendState(this.snapshot()));
    bridge.widgets.onRequestState(() => bridge.widgets.sendState(this.snapshot()));
    bridge.widgets.onCommand((cmd) => {
      switch (cmd.type) {
        case 'alarm-pause':
          this.tools.pauseAlarm(cmd.id);
          break;
        case 'alarm-resume':
          this.tools.resumeAlarm(cmd.id);
          break;
        case 'alarm-restart':
          this.tools.restartAlarm(cmd.id);
          break;
        case 'alarm-snooze':
          this.tools.snoozeAlarm(cmd.id);
          break;
        case 'alarm-remove':
          this.tools.removeAlarm(cmd.id);
          break;
        case 'alarm-close':
          this.tools.overlayClosed.set(true);
          break;
        case 'note-open':
          this.tools.toggleOpen(cmd.id);
          break;
        case 'note-unpin':
          this.tools.togglePin(cmd.id);
          break;
        case 'note-task':
          this.tools.toggleTask(cmd.id, cmd.taskId);
          break;
      }
    });
  }
}
