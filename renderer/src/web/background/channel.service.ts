import { Injectable, signal } from '@angular/core';
import { bridge, type ChannelStatus } from './bridge';

export const TWITCH_URL = 'https://www.twitch.tv/zahduk';
export const YOUTUBE_URL = 'https://www.youtube.com/@zahduk';
export const DISCORD_URL = 'https://discord.gg/aby2dDHtgt';
export const SUPPORT_URL = 'https://livepix.gg/zahduk';
export const GITHUB_URL = 'https://github.com/zahduk/guia-do-exilado';

@Injectable({ providedIn: 'root' })
export class ChannelService {
  readonly status = signal<ChannelStatus | null>(null);

  constructor() {
    void bridge.channel.get().then((s) => s && this.status.set(s));
    bridge.channel.onStatus((s) => this.status.set(s));
    void bridge.channel.refresh().then((s) => s && this.status.set(s));
  }

  open(url: string): void {
    void bridge.files.openExternal(url);
  }
}
