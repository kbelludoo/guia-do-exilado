'use strict';
// Trade site search URL for an item suggested by a followed build ("Minha build" tab and Alt+B card).
// Same query as nim/src/follow_trade.nim: uniques by name (+ base), others by base type + rarity.

function clean(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function buildFollowItemTradeQuery(item) {
  const name = clean(item && item.name);
  const base = clean(item && item.base);
  const rarity = clean(item && item.rarity).toLowerCase();
  const query = { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }] };
  if (rarity === 'unique') {
    if (name) {
      query.name = name;
      if (base && base !== name) query.type = base;
    } else if (base) query.type = base;
  } else if (rarity === 'rare' || rarity === 'magic' || rarity === 'normal') {
    if (base && (base !== name || rarity !== 'magic')) {
      query.type = base;
      query.filters = { type_filters: { filters: { rarity: { option: rarity } } } };
    } else if (name) query.term = name;
    else if (base) query.type = base;
  } else if (name) query.term = name;
  else if (base) query.type = base;
  return { query, sort: { price: 'asc' } };
}

function followItemTradeUrl(item, league, lang) {
  const region = /^pt/i.test(clean(lang)) ? '/br' : '';
  const lg = clean(league) || 'Standard';
  const q = buildFollowItemTradeQuery(item);
  return `https://pathofexile2.com${region}/trade/search/poe2/${encodeURIComponent(lg)}?q=${encodeURIComponent(JSON.stringify(q))}`;
}

module.exports = { buildFollowItemTradeQuery, followItemTradeUrl };
