import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { FollowPageComponent } from '../builds/follow/follow-page.component';

@Component({
  selector: 'app-my-build',
  imports: [FollowPageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-follow-page (openLibrary)="openLibrary()" />`,
  styles: `
    :host {
      display: block;
      height: 100%;
    }
  `,
})
export class MyBuildComponent {
  private readonly router = inject(Router);

  protected openLibrary(): void {
    void this.router.navigateByUrl('/builds');
  }
}
