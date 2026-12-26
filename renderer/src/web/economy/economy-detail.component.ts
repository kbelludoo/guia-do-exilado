import { ChangeDetectionStrategy, Component, Input, computed, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { EconomyChartComponent } from './economy-chart.component';
import { EconomyState, KINDS, Row } from './economy.state';
import { ninjaLeagueSlug } from '../background/ninja-slug';

@Component({
  selector: 'app-economy-detail',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, EconomyChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './economy-detail.component.html',
  styleUrls: ['./shared.scss', './economy-detail.component.scss'],
})
export class EconomyDetailComponent {
  protected readonly state = inject(EconomyState);
  @Input({ required: true }) d!: Row;

  protected readonly chart = computed(() => {
    const r = this.state.detail();
    return r && r.series.filter((v) => v !== null).length > 1 ? { series: r.series, change: r.change ?? 0 } : null;
  });
  protected readonly format = (v: number): string => this.state.fmt(v);

  protected openNinja(r: Row): void {
    const slug = KINDS.find((k) => k.id === r.kind)?.slug ?? 'currency';
    void bridge.files.openExternal(`https://poe.ninja/poe2/economy/${ninjaLeagueSlug(this.state.league())}/${slug}/${r.detailsId}`);
  }
}
