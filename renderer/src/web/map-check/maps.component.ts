import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MapsEditorComponent } from './maps-editor.component';
import { MapsHomeComponent } from './maps-home.component';
import { MapsState } from './maps.state';

@Component({
  selector: 'app-maps',
  imports: [MapsEditorComponent, MapsHomeComponent],
  providers: [MapsState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './maps.component.html',
  styleUrl: './maps.component.scss',
})
export class MapsComponent {
  protected readonly state = inject(MapsState);
}
