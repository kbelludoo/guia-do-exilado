import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { DataService } from '../background/data.service';
import { ItemArtService } from './item-art.service';
import { ItemInfoState } from './item-info.state';
import { ItemLangService } from './item-lang.service';
import { ItemTilesComponent } from './item-tiles.component';
import { ItemVerdictComponent } from './item-verdict.component';
import { TPipe } from '../i18n/i18n';

// Only reads the clipboard.
@Component({
  selector: 'app-item-info',
  imports: [ItemVerdictComponent, ItemTilesComponent, TPipe],
  providers: [ItemInfoState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './item-info.component.html',
  styleUrls: ['./shared.scss', './item-info.component.scss'],
})
export class ItemInfoComponent implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private lang = inject(ItemLangService);
  protected readonly state = inject(ItemInfoState);

  constructor() {
    document.body.classList.add('hud-mode');
    inject(ItemArtService).load();
    // Read while the window is still hidden, so the first Portuguese item doesn't wait for the lists.
    if (inject(DataService).namesMode() === 'pt') void this.lang.load();
    this.state.unsub = bridge.item.onShow((text) => {
      this.state.expanded.set(false);
      this.state.raw.set(text);
      this.state.langError.set('');
      // Without the dictionaries the item would be read as English (wrong result), so a failure is shown instead.
      if (this.lang.isPt(text)) {
        void this.lang.load().then((err) => {
          if (err && this.state.raw() === text) this.state.langError.set(err);
        });
      }
    });
  }

  ngAfterViewInit(): void {
    const panel = this.host.nativeElement as HTMLElement;
    this.state.ro = new ResizeObserver(() => this.sendSize());
    this.state.ro.observe(panel);
  }

  private sendSize(): void {
    const el = (this.host.nativeElement as HTMLElement).querySelector('.card') as HTMLElement | null;
    if (el) bridge.item.size(Math.ceil(el.getBoundingClientRect().height) + 8);
  }

  ngOnDestroy(): void {
    this.state.unsub?.();
    this.state.ro?.disconnect();
  }
}
