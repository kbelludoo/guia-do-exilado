import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { VouchReminder } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { STARS, TYPE_IMAGES, span } from './services-view';
import { VouchRemindersService } from './vouch-reminders.service';

@Component({
  selector: 'app-vouch-reminders',
  imports: [BusyDirective, FormsModule, IconComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vouch-reminders.component.html',
  styleUrl: './vouch-reminders.component.scss',
})
export class VouchRemindersComponent {
  protected readonly reminders = inject(VouchRemindersService);
  private i18n = inject(I18n);
  protected readonly stars = STARS;
  protected readonly picked = signal<Readonly<Record<number, number>>>({});
  protected readonly texts = signal<Readonly<Record<number, string>>>({});
  protected readonly over = signal<{ id: number; n: number } | null>(null);

  protected image(r: VouchReminder): string {
    return TYPE_IMAGES[r.type] ?? '';
  }

  protected ago(r: VouchReminder): string {
    return span(this.i18n, this.reminders.now() - r.askedAt);
  }

  // Stars painted: the ones under the mouse, or the ones picked.
  protected lit(id: number): number {
    const over = this.over();
    return over?.id === id ? over.n : (this.picked()[id] ?? 0);
  }

  protected pick(id: number, n: number): void {
    this.picked.update((p) => ({ ...p, [id]: n }));
  }

  protected setText(id: number, text: string): void {
    this.texts.update((t) => ({ ...t, [id]: text }));
  }

  protected send(id: number): void {
    const stars = this.picked()[id];
    if (stars) void this.reminders.rate(id, stars, (this.texts()[id] ?? '').trim());
  }
}
