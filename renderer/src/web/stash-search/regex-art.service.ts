import { Injectable, inject, signal } from '@angular/core';
import { IconsService } from '../background/icons.service';

const FILES = ['equipment-icons.json', 'base-icons.json'];

// Real item pictures for the Regex lists, by official English name.
@Injectable({ providedIn: 'root' })
export class RegexArtService {
  private readonly icons = inject(IconsService);
  private readonly bases = signal<Record<string, string>>({});
  private started: Promise<void> | null = null;

  // A failed load is tried again next time; meanwhile the lists show the drawn icons.
  load(): Promise<void> {
    const names = (file: string): Promise<Record<string, string>> =>
      fetch('data/' + file)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((j: { names?: Record<string, string> }) => j.names ?? {});
    this.started ??= Promise.all([this.icons.load(), ...FILES.map(names)])
      .then(([, ...maps]) => this.bases.set(Object.assign({}, ...maps)))
      .catch(() => {
        this.started = null;
      });
    return this.started;
  }

  get(name: string): string {
    return this.bases()[name.toLowerCase()] || this.icons.get(name);
  }
}
