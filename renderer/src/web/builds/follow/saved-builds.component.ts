import { ChangeDetectionStrategy, Component, ElementRef, Injector, WritableSignal, afterNextRender, inject, signal } from '@angular/core';
import { DataService } from '../../background/data.service';
import type { PobBuildProfile } from '../../background/models';
import { PobService } from '../../background/pob.service';
import { I18n, TPipe } from '../../i18n/i18n';
import { BusyDirective } from '../../ui/busy.directive';
import { IconComponent } from '../../ui/icon.component';
import { FollowService } from './follow.service';

// PoB builds kept by the app: follow, rename or delete one, or open another file.
@Component({
  selector: 'app-saved-builds',
  imports: [BusyDirective, TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <h3>{{ 'follow.saved' | t }}</h3>
      <button type="button" class="btn small" [disabled]="busy()" [appBusy]="busy()" (click)="openFile()"><app-icon name="folder" [size]="14" /> {{ 'follow.saved.file' | t }}</button>
    </header>
    @if (failed()) {
      <p class="err" role="alert">{{ 'follow.saved.failed' | t }}</p>
    }
    @if (pob.profiles().length) {
      <ul>
        @for (p of pob.profiles(); track p.id) {
          <li [class.on]="pob.followedProfile()?.id === p.id">
            @if (editing() === p.id) {
              <input #name [value]="p.name" maxlength="50" [attr.aria-label]="'follow.saved.rename' | t" (keydown.enter)="rename(p.id, name.value)" (keydown.escape)="$event.preventDefault(); stopEditing(p.id)" />
              <button type="button" class="icon-btn" [attr.aria-label]="'character.save' | t" (click)="rename(p.id, name.value)"><app-icon name="check" [size]="14" /></button>
            } @else {
              <button type="button" class="main" [disabled]="busy() || pob.followedProfile()?.id === p.id" [appBusy]="busy()" (click)="use(p.id)">
                <b>{{ p.name }}</b>
                <small>{{ info(p) }}</small>
              </button>
              @if (pob.followedProfile()?.id === p.id) {
                <span class="tag">{{ 'follow.saved.on' | t }}</span>
              }
              <button type="button" class="icon-btn" [attr.data-rename]="p.id" [title]="'follow.saved.rename' | t" [attr.aria-label]="'follow.saved.rename' | t" (click)="open(editing, p.id)"><app-icon name="edit" [size]="14" /></button>
              @if (asking() === p.id) {
                <button type="button" class="btn small danger" (click)="$event.detail < 2 && remove(p.id)" (blur)="asking.set('')">{{ 'follow.saved.deleteSure' | t }}</button>
              } @else {
                <button type="button" class="icon-btn" [title]="'follow.saved.delete' | t" [attr.aria-label]="'follow.saved.delete' | t" (click)="open(asking, p.id)"><app-icon name="trash" [size]="14" /></button>
              }
            }
          </li>
        }
      </ul>
    } @else {
      <p class="none">{{ 'follow.saved.none' | t }}</p>
    }
  `,
  styleUrl: './saved-builds.component.scss',
})
export class SavedBuildsComponent {
  protected readonly pob = inject(PobService);
  private readonly follow = inject(FollowService);
  private readonly data = inject(DataService);
  private readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly editing = signal('');
  protected readonly asking = signal('');
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  protected info(p: PobBuildProfile): string {
    const asc = p.meta?.ascendClassName;
    const cls = asc && asc !== 'None' ? asc : p.meta?.className;
    return [cls ? this.data.gameName(cls, 'classes') : '', p.meta?.level ? `${this.i18n.t('level.char')} ${p.meta.level}` : ''].filter(Boolean).join(' · ');
  }

  protected async use(id: string): Promise<void> {
    this.busy.set(true);
    this.failed.set(false);
    try {
      this.failed.set(!(await this.follow.followProfile(id)).ok);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  protected async openFile(): Promise<void> {
    const before = new Set(this.pob.profiles().map((p) => p.id));
    this.busy.set(true);
    try {
      const prof = await this.pob.addProfileFromXml();
      if (!prof) return;
      await this.use(prof.id);
      // Not a PoB2 build: it does not stay in the list.
      if (this.failed() && !before.has(prof.id)) await this.follow.removeProfile(prof.id);
    } finally {
      this.busy.set(false);
    }
  }

  // The clicked button is replaced: focus goes to what took its place.
  protected open(state: WritableSignal<string>, id: string): void {
    this.editing.set('');
    this.asking.set('');
    state.set(id);
    afterNextRender(() => this.host.querySelector<HTMLElement>('li input, li .danger')?.focus(), { injector: this.injector });
  }

  protected rename(id: string, name: string): void {
    const before = this.nameOf(id);
    this.pob.renameProfile(id, name);
    this.stopEditing(id);
    // The followed build takes the new name in its page and card too.
    if (this.nameOf(id) !== before && this.pob.followedProfile()?.id === id) void this.use(id);
  }

  private nameOf(id: string): string | undefined {
    return this.pob.profiles().find((p) => p.id === id)?.name;
  }

  protected stopEditing(id: string): void {
    this.editing.set('');
    afterNextRender(() => this.host.querySelector<HTMLElement>(`[data-rename="${CSS.escape(id)}"]`)?.focus(), { injector: this.injector });
  }

  protected async remove(id: string): Promise<void> {
    this.asking.set('');
    await this.follow.removeProfile(id);
  }
}
