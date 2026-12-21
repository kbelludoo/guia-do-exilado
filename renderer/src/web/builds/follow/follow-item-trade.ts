import type { FollowItem } from '../../../../../ipc/models';
import { bridge } from '../../background/bridge';
import { buildFollowSearchIdUrl, encodeFollowSearchId, parseFollowTradeUrl } from './follow-item-price';

// Minha build tab and Alt+B card: official Trade search for a suggested item, opened in the browser.
// Generates the H4sI... gzipped searchId URL locally with ZERO API requests to GGG.
export async function openFollowItemTrade(item: FollowItem): Promise<boolean> {
  try {
    const res = await bridge.follow.searchItem(item);
    let url = res.ok ? res.data?.url : '';
    if (!url || !/^https:\/\/pathofexile2\.com\/(?:br\/)?trade\/search\/poe2\//.test(url)) return false;
    const parsed = parseFollowTradeUrl(url);
    if (parsed) {
      const token = await encodeFollowSearchId(parsed.query);
      if (token) {
        url = buildFollowSearchIdUrl('', parsed.league, token);
      }
    }
    url = url.replace(/^https:\/\/pathofexile2\.com\/br\/trade\//, 'https://pathofexile2.com/trade/');
    await bridge.files.openExternal(url);
    return true;
  } catch {
    return false;
  }
}
