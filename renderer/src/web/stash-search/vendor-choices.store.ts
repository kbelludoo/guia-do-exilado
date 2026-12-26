import { Injectable, signal } from '@angular/core';

// The Vendor choices, kept while the app is open like the other categories (mod-regex.store.ts).
@Injectable({ providedIn: 'root' })
export class VendorChoicesStore {
  readonly classes = signal<Set<string>>(new Set());
  readonly options = signal<Set<string>>(new Set());
  readonly modMode = signal<'any' | 'all'>('any');
  readonly moveSpeed = signal(0);
  readonly minItemLevel = signal(0);
  readonly maxReqLevel = signal(0);
  readonly saveName = signal('');
  readonly fromSaved = signal<string | null>(null);
  // Saving again with other choices makes a new search instead of replacing it.
  justSavedId: string | null = null;
}
