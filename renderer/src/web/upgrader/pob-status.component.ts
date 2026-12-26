import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pobInstallState, pobInstallText } from '../background/pob-install';
import { PobService } from '../background/pob.service';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';

// A dot while PoB2 is fine; red, with the ways to fix it open, when its folder is missing or wrong.
@Component({
  selector: 'app-pob-status',
  imports: [BusyDirective, TPipe, RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open() || broken()) {
      <button type="button" class="link-btn" [disabled]="pob.busy()" [appBusy]="pob.busy()" (click)="detect()"><app-icon name="search" [size]="14" /> {{ 'pob.install.detect' | t }}</button>
      <button type="button" class="link-btn" [disabled]="pob.busy() || pob.picking()" [appBusy]="pob.picking()" (click)="pob.pickPobFolder()"><app-icon name="folder" [size]="14" /> {{ 'pob.install.pick' | t }}</button>
      <a class="link-btn" routerLink="/configuracoes" [queryParams]="{ s: 'game' }"><app-icon name="gear" [size]="14" /> {{ 'nav.settings' | t }}</a>
    }
    <button type="button" class="st" [class.bad]="broken()" [class.wait]="state() === 'searching'" [title]="text()" [attr.aria-expanded]="open() || broken()" (click)="open.set(!open())">
      <i aria-hidden="true"></i>{{ (state() === 'ok' ? 'upg.pob.ok' : state() === 'searching' ? 'pob.install.searching' : 'upg.pob.missing') | t }}
    </button>
  `,
  styles: `
    :host {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 14px;
      font-size: var(--fs-sm);
    }
    a {
      text-decoration: none;
    }
    .st {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 0;
      border: 0;
      background: none;
      color: var(--text-2);
      font: inherit;
      cursor: pointer;
    }
    i {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--ok);
      box-shadow: 0 0 8px rgba(127, 209, 139, 0.6);
    }
    .wait i {
      background: var(--muted);
      box-shadow: none;
    }
    .bad {
      color: #f7b3aa;
      i {
        background: var(--danger);
        box-shadow: 0 0 8px rgba(236, 106, 90, 0.6);
      }
    }
  `,
})
export class PobStatusComponent {
  protected readonly pob = inject(PobService);
  private readonly i18n = inject(I18n);
  protected readonly open = signal(false);
  protected readonly state = computed(() => pobInstallState(this.pob));
  protected readonly broken = computed(() => this.state() === 'bad' || this.state() === 'missing');
  protected readonly text = computed(() => pobInstallText(this.pob, this.i18n));

  protected async detect(): Promise<void> {
    await this.pob.discover(true);
    if (this.state() === 'ok' && this.pob.activeProfile() && !this.pob.loadedBuild()) await this.pob.loadActiveProfile();
  }
}
