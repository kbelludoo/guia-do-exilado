import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, NavigationSkipped, Router, type Params } from '@angular/router';
import { filter } from 'rxjs';
import { bridge } from '../background/bridge';
import { DISCORD_URL } from '../background/channel.service';
import type { HotkeyId } from '../ui/hotkey-state';
import { helpTarget } from './help-topics';

// Where Start here is: read from the address, so links from other screens and "back" just work.
@Injectable()
export class HelpNavService {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });

  readonly target = computed(() => helpTarget((p) => this.params().get(p)));
  readonly query = signal('');
  // The hotkey row that must scroll in and wait for a key once "Hotkeys" is on screen.
  readonly wantedKey = signal<HotkeyId | 'refused' | ''>('');

  constructor() {
    // Skipped = the same address again, such as the menu entry of this page: the search results still have to go.
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd || e instanceof NavigationSkipped),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.query.set(''));
  }

  home(): void {
    this.go({});
  }

  keys(focus: HotkeyId | 'refused' | '' = ''): void {
    this.wantedKey.set(focus);
    this.go({ v: 'keys' });
  }

  list(kind: 'app' | 'game'): void {
    this.go({ v: kind });
  }

  topic(id: string): void {
    this.go({ s: id });
  }

  fix(flow = ''): void {
    this.go(flow ? { v: 'fix', p: flow } : { v: 'fix' });
  }

  open(route: string): void {
    void this.router.navigateByUrl(route);
  }

  discord(): void {
    void bridge.files.openExternal(DISCORD_URL);
  }

  private go(queryParams: Params): void {
    // Going from one subject to another keeps a single step back to where the player came from.
    void this.router.navigate([], { relativeTo: this.route, queryParams, replaceUrl: this.target().view !== 'home' });
  }
}
