import type { FollowItem } from '../../../../../ipc/models';
import { bridge } from '../../background/bridge';

// Minha build tab and Alt+B card: official Trade search for a suggested item, opened in the browser
// (the URL is built by the app backend; nothing is read from the game).
export async function openFollowItemTrade(item: FollowItem): Promise<boolean> {
  try {
    const res = await bridge.follow.searchItem(item);
    const url = res.ok ? res.data?.url : '';
    if (!url || !/^https:\/\/pathofexile2\.com\/(?:br\/)?trade\/search\/poe2\//.test(url)) return false;
    await bridge.files.openExternal(url);
    return true;
  } catch {
    return false;
  }
}
