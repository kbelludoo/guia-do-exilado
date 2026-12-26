import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { HelpNavService } from './help-nav.service';
import { slidesOf } from './help-topics';

@Component({
  selector: 'app-help-game',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>{{ 'start2.topic.' + topic() | t }}</h2>
    @for (s of parts(); track s.id) {
      <section class="card">
        <div class="top">
          <div>
            @let title = 'start2.' + s.id + '.title' | t;
            @if (title !== ('start2.topic.' + topic() | t)) {
              <h3>{{ title }}</h3>
            }
            <p>{{ 'start2.' + s.id + '.text' | t }}</p>
            @if (s.goto; as g) {
              <button type="button" class="btn small" (click)="nav.open(g.route)">{{ g.label | t }} →</button>
            }
          </div>
          @if (s.art; as art) {
            <div class="art">
              @for (src of art; track src) {
                <img [src]="src" alt="" />
              }
            </div>
          }
        </div>
        <div class="pts" [class.two]="s.points.length % 2 === 0">
          @for (p of s.points; track p.id) {
            <div class="pt">
              @if (p.img) {
                <img [src]="p.img" alt="" />
              }
              <div>
                <b>{{ 'start2.' + s.id + '.' + p.id + '.t' | t }}</b>
                <span>{{ 'start2.' + s.id + '.' + p.id + '.d' | t }}</span>
              </div>
            </div>
          }
        </div>
      </section>
    }
  `,
  styleUrls: ['./shared.scss', './help-game.component.scss'],
})
export class HelpGameComponent {
  protected readonly nav = inject(HelpNavService);
  readonly topic = input.required<string>();
  protected readonly parts = computed(() => slidesOf(this.topic()));
}
