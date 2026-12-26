import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { I18n, TPipe } from '../i18n/i18n';
import { SessionTrackerService } from './session-tracker.service';
import { formatDuration, summarize } from './session-core';

// End-of-session card: opens by itself in the main window when the game closes (Settings > Behaviour turns it off).
@Component({
  selector: 'app-session-recap',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (svc.recap(); as s) {
      <div class="back" role="presentation" (click)="close()">
        <div class="card" role="dialog" aria-modal="true" [attr.aria-label]="'sess.recap' | t" (click)="$event.stopPropagation()">
          <div class="hd">
            <span>{{ 'sess.recap' | t }}</span>
            <button type="button" class="x" [title]="'sess.close' | t" [attr.aria-label]="'sess.close' | t" (click)="close()"><span aria-hidden="true">×</span></button>
          </div>
          <div class="bd">
            <div class="muted small">{{ when() }}@if (s.character) { · {{ s.character }}}</div>
            @if (sum(); as m) {
              <div class="big">
                <div class="stat"><span class="k">{{ 'sess.recap.time' | t }}</span><b class="v">{{ dur(m.played) }}</b></div>
                <div class="stat"><span class="k">{{ 'sess.maps' | t }}</span><b class="v">{{ m.maps }}</b></div>
                <div class="stat"><span class="k">{{ 'sess.recap.perHour' | t }}</span><b class="v">{{ perHour(m.perHour) }}</b></div>
              </div>
              <div class="small">{{ 'sess.recap.line' | t: { deaths: s.deaths, levels: s.levels, share: m.mapShare } }}</div>
            }
            <div class="btns">
              <button type="button" class="btn primary" (click)="details()">{{ 'sess.recap.details' | t }}</button>
              <button type="button" class="btn ghost" (click)="close()">{{ 'sess.close' | t }}</button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .back {
      position: fixed;
      inset: 0;
      z-index: 60;
      display: grid;
      place-items: center;
      background: rgba(0, 0, 0, 0.55);
    }
    .card {
      width: min(560px, 92vw);
      border: 1px solid var(--copper-dim);
      border-radius: 14px;
      background: var(--panel);
      box-shadow: var(--shadow);
      overflow: hidden;
    }
    .hd {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      border-bottom: 1px solid var(--line);
      font-family: var(--font-title);
      font-size: var(--fs-lg);
      color: var(--title);
    }
    .x {
      display: grid;
      place-items: center;
      width: 28px;
      height: 28px;
      border: none;
      font-size: var(--fs-lg);
      border-radius: 8px;
      background: none;
      color: var(--muted);
      cursor: pointer;
      &:hover {
        color: var(--text);
        background: rgba(255, 255, 255, 0.05);
      }
    }
    .bd {
      padding: 16px 18px;
    }
    .muted {
      color: var(--muted);
    }
    .small {
      font-size: var(--fs-sm);
    }
    .big {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
      margin: 10px 0 12px;
    }
    .stat {
      display: grid;
      gap: 4px;
      padding: 10px 12px;
      border: 1px solid var(--glass-line);
      border-radius: 12px;
      background: var(--glass);
      .k {
        font-size: var(--fs-xs);
        color: var(--muted);
      }
      .v {
        font-family: var(--font-title);
        font-size: var(--fs-xl);
        color: var(--title);
      }
    }
    .btns {
      display: flex;
      gap: 8px;
      margin-top: 14px;
    }
  `,
})
export class SessionRecapComponent {
  protected readonly svc = inject(SessionTrackerService);
  private i18n = inject(I18n);
  private router = inject(Router);
  protected readonly dur = formatDuration;

  protected readonly sum = computed(() => {
    const s = this.svc.recap();
    return s ? summarize(s) : null;
  });

  protected readonly when = computed(() => {
    const s = this.svc.recap();
    if (!s) return '';
    const locale = this.i18n.locale();
    const t = (ms: number): string => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return `${new Date(s.start).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}, ${t(s.start)} – ${t(s.end)}`;
  });

  protected perHour(n: number): string {
    return n.toLocaleString(this.i18n.locale(), { maximumFractionDigits: 1 });
  }

  protected close(): void {
    this.svc.closeRecap();
  }

  protected details(): void {
    const s = this.svc.recap();
    if (!s) return;
    this.svc.showDetails(s.id);
    void this.router.navigateByUrl('/sessoes');
  }
}
