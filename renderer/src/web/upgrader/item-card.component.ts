import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { EMPTY_CARD, type CardView } from './item-card';

@Component({
  selector: 'app-item-card',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <span class="pic">
        @if (image()) {
          <img [src]="image()" alt="" />
        } @else {
          <app-icon [name]="icon()" [size]="34" [stroke]="1.2" />
        }
      </span>
      <div class="who">
        <small>{{ label() }}</small>
        <b [class]="'r-' + card().rarity">{{ name() }}</b>
        @if (base() && base() !== name()) {
          <small>{{ base() }}</small>
        }
      </div>
    </header>
    @if (!compact()) {
      @if (card().props.length) {
        <dl>
          @for (p of card().props; track $index) {
            <div>
              <dt>{{ p.label }}</dt>
              <dd>{{ p.value }}</dd>
            </div>
          }
        </dl>
      }
      @if (card().mods.length) {
        <ul>
          @for (m of card().mods; track $index) {
            <li [class]="'k-' + m.kind">
              {{ m.text }}
              @if (m.tier) {
                <span class="tier" [class.s]="m.tier.startsWith('S')">{{ m.tier }}</span>
              }
            </li>
          }
        </ul>
      }
      @if (card().flags.length) {
        <p class="flags">{{ card().flags.join(' · ') }}</p>
      }
    }
  `,
  styleUrl: './item-card.component.scss',
})
export class ItemCardComponent {
  readonly image = input('');
  readonly icon = input('gem');
  readonly label = input('');
  readonly name = input('');
  readonly base = input('');
  readonly card = input<CardView>(EMPTY_CARD);
  // Header only.
  readonly compact = input(false);
}
