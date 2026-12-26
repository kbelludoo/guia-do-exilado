import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { UpgradeSearchService } from './upgrade-search.service';

@Component({
  selector: 'app-search-status',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!s.auth().loggedIn) {
      <p class="line">
        <app-icon name="info" [size]="15" /> {{ 'pob.up.auth.hint' | t }}
        <button type="button" class="link-btn" [disabled]="s.authBusy()" [attr.aria-busy]="s.authBusy() || null" (click)="s.login()">{{ (s.authBusy() ? 'set.price.login.waiting' : 'set.price.login.login') | t }}</button>
      </p>
    }
    @if (s.tempBaselineLabel()) {
      <p class="line hl" [title]="'pob.up.temp.hint' | t">
        <app-icon name="swap" [size]="15" /> {{ 'pob.up.temp.label' | t: { item: s.tempBaselineLabel() } }}
        <button type="button" class="link-btn" (click)="s.clearTempBaseline()">{{ 'pob.up.temp.clear' | t }}</button>
      </p>
    } @else if (s.detectedNotice()) {
      <p class="line"><app-icon name="check" [size]="15" /> {{ s.detectedNotice() }}</p>
    }
    @if (s.loadingMeta()) {
      <p class="wait-line" role="status">{{ 'busy.loading' | t }}</p>
    }
    @if (s.itemNotice()) {
      <p class="line warn" role="status"><app-icon name="info" [size]="15" /> {{ s.itemNotice() }}</p>
    }
    @if (s.error()) {
      <p class="line bad" role="alert">
        <span>{{ s.error() }}</span>
        <button type="button" class="link-btn" (click)="s.error.set('')">{{ 'widget.close' | t }}</button>
      </p>
    }
    @if (s.searching()) {
      <div class="progress" role="progressbar" [attr.aria-valuenow]="s.progressRatio() * 100" aria-valuemin="0" aria-valuemax="100" [attr.aria-label]="s.progressText()">
        <div class="bar"><i [style.transform]="'scaleX(' + s.progressRatio() + ')'"></i></div>
        <span>{{ s.progressText() }}</span>
      </div>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin: 0;
      color: var(--muted);
      font-size: var(--fs-sm);
    }
    .hl {
      color: var(--copper-2);
    }
    .warn {
      color: #f7c88f;
    }
    .bad {
      color: #f7b3aa;
    }
    .progress {
      display: flex;
      align-items: center;
      gap: var(--space-md);
      color: var(--muted);
      font-size: var(--fs-sm);
    }
    .bar {
      flex: 1;
      height: 6px;
      overflow: hidden;
      border-radius: 999px;
      background: var(--bg-2);
    }
    i {
      display: block;
      height: 100%;
      background: linear-gradient(90deg, var(--copper-dim), var(--copper));
      transform-origin: left;
      transition: transform 0.4s ease;
    }
  `,
})
export class SearchStatusComponent {
  protected readonly s = inject(UpgradeSearchService);
}
