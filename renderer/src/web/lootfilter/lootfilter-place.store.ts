import { Injectable, signal } from '@angular/core';

// The open category, kept while the app is open so leaving the Loot Filter does not lose it.
@Injectable({ providedIn: 'root' })
export class LootfilterPlaceStore {
  readonly open = signal('');
}
