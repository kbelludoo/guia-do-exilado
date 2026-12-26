import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { HelpNavService } from './help-nav.service';
import { HelpRichComponent } from './help-rich.component';

const NOTE_MS = 6000;

// How to send a bug: get debug.log, enter the Discord room, drop the file there.
@Component({
  selector: 'app-help-report',
  imports: [TPipe, IconComponent, HelpRichComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'card' },
  template: `
    <header>
      <h3>{{ 'help.report' | t }}</h3>
      <app-help-rich class="idea" [text]="'help.report.idea' | t" />
    </header>
    <ol>
      <li>
        <i>1</i>
        <div>
          <app-help-rich class="what" [text]="'help.report.1' | t" />
          <small role="status" [class.warn]="folder() === 'fail'">{{ (folder() === 'fail' ? 'help.report.1.fail' : folder() === 'ok' ? 'help.report.1.ok' : 'help.report.1.d') | t }}</small>
        </div>
        <button type="button" class="btn primary small" (click)="openFolder()"><app-icon name="folder" [size]="16" /> {{ 'help.report.folder' | t }}</button>
      </li>
      <li>
        <i>2</i>
        <div>
          <app-help-rich class="what" [text]="'help.report.2' | t" />
          <small>{{ 'help.report.2.d' | t }}</small>
        </div>
        <button type="button" class="btn primary small" (click)="nav.discord()"><app-icon name="chat" [size]="16" /> {{ 'help.report.discord' | t }}</button>
      </li>
      <li>
        <i>3</i>
        <div>
          <app-help-rich class="what" [text]="'help.report.3' | t" />
          <small>{{ 'help.report.3.d' | t }}</small>
        </div>
      </li>
    </ol>
  `,
  styleUrls: ['./shared.scss', './help-report.component.scss'],
})
export class HelpReportComponent {
  protected readonly nav = inject(HelpNavService);
  protected readonly folder = signal<'' | 'ok' | 'fail'>('');
  private timer = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async openFolder(): Promise<void> {
    const ok = await bridge.files.openDebugLog().catch(() => false);
    this.folder.set(ok ? 'ok' : 'fail');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.folder.set(''), NOTE_MS);
  }
}
