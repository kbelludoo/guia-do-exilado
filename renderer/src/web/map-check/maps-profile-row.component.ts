import { ChangeDetectionStrategy, Component, ElementRef, HostListener, Injector, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { ClickOutsideDirective } from '../ui/click-outside.directive';
import { IconComponent } from '../ui/icon.component';
import { type MenuPos, NO_MENU_POS, menuLeft, menuPosFor } from '../ui/menu-pos';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { FARM_PRESETS, MapInfoService } from './map-info.service';
import { MapsState, MarkKind } from './maps.state';

interface ProfileForm {
  action: 'new' | 'import' | 'rename';
  // The profile being renamed: another one may be chosen while the form is open.
  from: string;
  text: string;
  preset: string;
}

// "Don't want" or "Want" on the side card: its profile and, when opened, what is marked.
@Component({
  selector: 'app-maps-profile-row',
  host: { '[class]': 'kind()', '[class.menu-open]': 'menuOpen()' },
  imports: [TPipe, IconComponent, SelectComponent, ClickOutsideDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps-profile-row.component.html',
  styleUrls: ['./maps-kind.scss', './maps-profile-row.component.scss'],
})
export class MapsProfileRowComponent {
  protected readonly state = inject(MapsState);
  protected readonly maps = inject(MapInfoService);
  private readonly i18n = inject(I18n);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly kind = input.required<MarkKind>();

  protected readonly open = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly menuPos = signal<MenuPos>(NO_MENU_POS);
  protected readonly form = signal<ProfileForm | null>(null);

  protected readonly rows = computed(() => this.state.marked(this.kind()));
  protected readonly names = computed(() => this.state.profileNames(this.kind()));
  protected readonly active = computed(() => this.state.activeProfile(this.kind()));
  protected readonly options = computed<SelectOption[]>(() => this.names().map((n) => ({ value: n, label: this.state.profileLabel(n) })));
  protected readonly presets = computed<SelectOption[]>(() => [
    ...FARM_PRESETS.map((p) => ({ value: p.id, label: this.i18n.t('map.preset.' + p.id) })),
    { value: 'copy', label: this.i18n.t('map.preset.copy') },
  ]);

  protected toggleMenu(ev: MouseEvent): void {
    if (this.menuOpen()) return this.menuOpen.set(false);
    const button = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    this.menuPos.set(menuPosFor(button));
    this.menuOpen.set(true);
    this.afterRender(() => {
      const menu = this.host.nativeElement.querySelector<HTMLElement>('.menu');
      if (menu) this.menuPos.update((p) => ({ ...p, left: menuLeft(button, menu.offsetWidth) }));
    });
  }

  @HostListener('window:resize')
  protected closeMenu(): void {
    this.menuOpen.set(false);
  }

  // The menu is fixed on the window, so it would stay behind when the card scrolls.
  @HostListener('window:wheel', ['$event'])
  protected closeMenuOnWheel(ev: WheelEvent): void {
    if (this.menuOpen() && !(ev.target as Element).closest('.menu')) this.menuOpen.set(false);
  }

  protected closeMenuToButton(): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.focusMenuButton();
  }

  protected closeForm(): void {
    this.form.set(null);
    this.focusMenuButton();
  }

  private focusMenuButton(): void {
    this.host.nativeElement.querySelector<HTMLElement>('.dots')?.focus();
  }

  protected openForm(action: ProfileForm['action']): void {
    this.menuOpen.set(false);
    const from = action === 'rename' ? this.active() : '';
    this.form.set({ action, from, text: from && this.state.profileLabel(from), preset: FARM_PRESETS[0].id });
    this.afterRender(() => {
      const field = this.host.nativeElement.querySelector<HTMLInputElement | HTMLTextAreaElement>('.form .txt');
      field?.focus();
      field?.select();
    });
  }

  protected patchForm(p: Partial<ProfileForm>): void {
    this.form.update((f) => f && { ...f, ...p });
  }

  protected submit(): void {
    const f = this.form();
    if (!f?.text.trim()) return;
    if (f.action === 'import') {
      const name = this.kind() === 'avoid' ? this.maps.importProfile(f.text) : this.maps.importFarm(f.text);
      this.state.flash(name ? this.i18n.t('map.profile.imported', { name }) : this.i18n.t('map.profile.importBad'));
      if (name) this.closeForm();
      return;
    }
    const from = f.from;
    // The default profile shows translated: leaving that text as it is changes nothing.
    if (from && f.text.trim() === this.state.profileLabel(from)) return this.closeForm();
    if (this.taken(f.text, from)) return this.state.flash(this.i18n.t('map.profile.exists'));
    if (this.kind() === 'avoid') from ? this.maps.renameProfile(from, f.text) : this.maps.createProfile(f.text);
    else from ? this.maps.renameFarm(from, f.text) : this.maps.createFarm(f.text, f.preset);
    this.closeForm();
  }

  private taken(name: string, except: string): boolean {
    const t = name.trim().toLowerCase();
    return this.names().some((n) => n !== except && (n.toLowerCase() === t || this.state.profileLabel(n).toLowerCase() === t));
  }

  protected async exportProfile(): Promise<void> {
    this.closeMenuToButton();
    const text = this.kind() === 'avoid' ? this.maps.exportProfile() : this.maps.exportFarm();
    const ok = await bridge.clipboard.write(text).catch(() => false);
    this.state.flash(this.i18n.t(ok ? 'map.profile.exported' : 'regex.copyFail'));
  }

  protected remove(): void {
    this.closeMenuToButton();
    this.form.set(null);
    const name = this.active();
    if (this.names().length < 2 || !confirm(this.i18n.t('map.profile.deleteConfirm', { name: this.state.profileLabel(name) }))) return;
    if (this.kind() === 'avoid') this.maps.deleteProfileNamed(name);
    else this.maps.deleteFarmNamed(name);
  }

  private afterRender(fn: () => void): void {
    afterNextRender(fn, { injector: this.injector });
  }
}
