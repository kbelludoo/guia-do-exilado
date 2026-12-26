import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { type Guide } from './guide-types';
import { GuidesState } from './guides.state';

@Component({
  selector: 'app-guide-card',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guide-card.component.html',
  styleUrls: ['../ui/library.scss', './shared.scss', './guide-card.component.scss'],
})
export class GuideCardComponent {
  protected readonly state = inject(GuidesState);
  readonly g = input.required<Guide>();
  protected readonly stopped = computed(() => this.state.stoppedAt(this.g()));
}
