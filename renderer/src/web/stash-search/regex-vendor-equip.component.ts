import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { RegexItemPicComponent } from './regex-item-pic.component';
import { CLASS_ICON, CLASS_ITEM } from './regex';
import { RegexState } from './regex.state';
import { VENDOR_CLASSES } from './vendor-regex';

@Component({
  selector: 'app-regex-vendor-equip',
  host: { style: 'display: contents' },
  imports: [IconComponent, RegexItemPicComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-vendor-equip.component.html',
  styleUrl: './regex-picks.scss',
})
export class RegexVendorEquipComponent {
  protected readonly state = inject(RegexState);
  protected readonly classGroups = VENDOR_CLASSES;
  protected readonly icon = CLASS_ICON;
  protected readonly item = CLASS_ITEM;
}
