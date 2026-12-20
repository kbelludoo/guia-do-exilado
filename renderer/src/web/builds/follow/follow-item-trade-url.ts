import type { FollowItem } from '../../../../../ipc/models';

// Official Trade site search for a followed build item. Same query as nim/src/follow_trade.nim and
// main/src/follow/follow-trade.cjs: uniques by name (+ base), rares, magics and normals by base + rarity.
export function buildFollowItemTradeQuery(item: Partial<FollowItem> | null | undefined): unknown {
  const name = String(item?.name ?? '').trim();
  const base = String(item?.base ?? '').trim();
  const rarity = String(item?.rarity ?? '').trim().toLowerCase();
  const query: Record<string, unknown> = { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }] };
  if (rarity === 'unique') {
    if (name) {
      query['name'] = name;
      if (base && base !== name) query['type'] = base;
    } else if (base) query['type'] = base;
  } else if (rarity === 'rare' || rarity === 'magic' || rarity === 'normal') {
    if (base && (base !== name || rarity !== 'magic')) {
      query['type'] = base;
      query['filters'] = { type_filters: { filters: { rarity: { option: rarity } } } };
    } else if (name) query['term'] = name;
    else if (base) query['type'] = base;
  } else if (name) query['term'] = name;
  else if (base) query['type'] = base;
  return { query, sort: { price: 'asc' } };
}

export function followItemTradeUrl(item: Partial<FollowItem> | null | undefined, league: string, lang: string): string {
  const region = /^pt/i.test(lang.trim()) ? '/br' : '';
  const lg = league.trim() || 'Standard';
  const q = buildFollowItemTradeQuery(item);
  return `https://pathofexile2.com${region}/trade/search/poe2/${encodeURIComponent(lg)}?q=${encodeURIComponent(JSON.stringify(q))}`;
}
