import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import type { ServiceKind } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { BusyDirective } from '../ui/busy.directive';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { SvcPicComponent } from './services-bits.component';
import { ServicesState } from './services.state';
import { typeKey, typesOf } from './services-view';

// Names too long for the panel.
const PANEL_LABEL: Readonly<Record<string, string>> = { trial: 'svc.panel.trial' };

// Frame of Serviços and Mercado: category panel, search line and room for the table.
@Component({
  selector: 'app-services-browse',
  imports: [BusyDirective, TPipe, IconComponent, SelectComponent, SvcPicComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './services-browse.component.html',
  styleUrl: './services-browse.component.scss',
})
export class ServicesBrowseComponent {
  protected readonly state = inject(ServicesState);
  readonly kind = input.required<ServiceKind>();
  readonly placeholder = input.required<string>();
  readonly sortOptions = input.required<SelectOption[]>();
  readonly type = model.required<string>();
  readonly query = model.required<string>();
  readonly nowOnly = model.required<boolean>();
  readonly sort = model.required<string>();

  protected readonly list = computed(() => this.state.lists()[this.kind()]);
  protected readonly error = computed(() => this.state.errors()[this.kind()]);
  protected readonly working = computed(() => !!this.state.loading() || this.state.refreshing());
  protected readonly types = computed(() => {
    const kind = this.kind();
    const all = this.list() ?? [];
    return typesOf(kind).map((id) => ({ id, label: PANEL_LABEL[id] ?? typeKey(kind, id), full: typeKey(kind, id), n: all.filter((s) => s.type === id).length }));
  });
}
