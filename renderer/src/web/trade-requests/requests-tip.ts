import type { TradeRequest } from '../background/bridge';
import type { GameTextService } from '../price-check/game-text.service';
import { toTip, type TipItem, type TipLine, type TradeItem } from '../price-check/trade/price-tip';
import { splitTitle } from './requests-view';

// What the card knows about a request's listing: still reading, read, or why not.
export type RequestItemState = { kind: 'loading' } | { kind: 'item'; item: unknown } | { kind: 'error'; error: string };

export interface RequestTipText {
  where: string;
  status: string;
}

// The game's item box when the listing was read; the name from the whisper otherwise. Footer lines in the app language.
export function requestTip(r: TradeRequest, state: RequestItemState, text: RequestTipText, game: GameTextService): TipItem {
  const read = state.kind === 'item' ? game.tip(toTip(state.item as TradeItem)) : null;
  const tip: TipItem = read ?? { icon: '', title: splitTitle(r.item).map((n) => game.name(n)), rarity: 'normal', sections: [] };
  const foot: TipLine[] = [];
  if (r.note) foot.push({ kind: 'flavour', text: `"${r.note}"` });
  if (text.where) foot.push({ kind: 'req', text: text.where });
  if (text.status) foot.push({ kind: 'req', text: text.status });
  return foot.length ? { ...tip, sections: [...tip.sections, foot] } : tip;
}
