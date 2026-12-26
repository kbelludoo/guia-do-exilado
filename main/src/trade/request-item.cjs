'use strict';
// Hover preview of a trade request: the seller's own listing, read once per request (one search + one fetch).
// Pure: the trade client comes in, so scripts/test-trade-requests.mjs runs it in plain Node.

// One fetch page; the trade site takes at most 10 ids.
const PAGE = 10;
// Same budget as the stash reading: a Ctrl+D in the middle still goes out at once.
const RESERVE = 2;
const WAIT_MS = 15_000;
// Only what the item box draws goes to the card (what price-tip.ts reads); the live search uses the same list.
const ITEM_KEYS = ['name', 'typeLine', 'baseType', 'rarity', 'frameType', 'ilvl', 'icon', 'corrupted', 'doubleCorrupted', 'duplicated', 'sanctified', 'identified', 'stackSize', 'maxStackSize', 'properties', 'requirements', 'sockets', 'socketedItems', 'grantedSkills', 'enchantMods', 'runeMods', 'implicitMods', 'fracturedMods', 'desecratedMods', 'explicitMods', 'craftedMods', 'mutatedMods', 'veiledMods', 'descrText', 'secDescrText', 'flavourText'];

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// "Grim Reach, Warmonger Bow" -> name + base; a single word group is the base itself.
function splitItem(text) {
  const s = String(text ?? '').trim();
  const i = s.lastIndexOf(', ');
  return i > 0 ? { name: s.slice(0, i).trim(), type: s.slice(i + 2).trim() } : { name: '', type: s };
}

const LETTER = /[\p{L}\p{M}]/u;
// Not in data/names-pt.json; the coin's own name comes after " - ".
const COIN = { "Prospero's Coin": 'Moeda de Prospero' };

function hasWords(text, words) {
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
    if (!LETTER.test(text[i - 1] ?? '') && !LETTER.test(text[i + words.length] ?? '')) return true;
  }
  return false;
}

// The English base the site searches by. A magic item is one name ("Cruel Obliterator Bow of Unmaking"): its base is the longest one inside.
// bases: English -> Portuguese (data/names-pt.json). More than one when two bases share the Portuguese name ("Cota de Malha").
function searchTypes(req, bases = {}) {
  const type = splitItem(req.item).type.split(/\s+- /)[0];
  const pt = req.lang === 'pt';
  if (!pt && bases[type]) return [type];
  let best = [];
  let size = 0;
  for (const [en, ptName] of Object.entries({ ...COIN, ...bases })) {
    const name = pt ? ptName : en;
    if (name.length < size || !hasWords(type, name)) continue;
    best = name.length > size ? [en] : [...best, en];
    size = name.length;
  }
  return best.length ? best : [type];
}

// By base only: the trade site knows unique names, not rare ones.
function buildItemQuery(type, account) {
  return {
    query: { status: { option: 'any' }, type, filters: { trade_filters: { filters: { account: { input: account } } } } },
    sort: { price: 'asc' },
  };
}

// The whisper counts the stash from 1 (left 1, top 1 = the corner); the site from 0.
function pickListing(results, req) {
  const rows = (Array.isArray(results) ? results : []).filter((r) => isObj(r?.item));
  const inTab = req.tab ? rows.filter((r) => r.listing?.stash?.name === req.tab) : rows;
  if (req.left != null && req.top != null) {
    const at = inTab.find((r) => Number(r.listing?.stash?.x) + 1 === req.left && Number(r.listing?.stash?.y) + 1 === req.top);
    if (at) return at;
  }
  const { name } = splitItem(req.item);
  const named = name ? inTab.filter((r) => r.item.name === name) : [];
  if (named.length === 1) return named[0];
  return inTab.length === 1 ? inTab[0] : null;
}

function pickItem(item) {
  const out = {};
  for (const k of ITEM_KEYS) if (item[k] !== undefined) out[k] = item[k];
  return out;
}

// { ok, item } or { ok: false, error: 'account' | 'not-found' | 'failed' }. A second search only when the base name is ambiguous.
async function readRequestItem({ trade, req, account, bases }) {
  if (!account) return { ok: false, error: 'account' };
  if (req.kind !== 'item' || !req.league || !splitItem(req.item).type) return { ok: false, error: 'not-found' };
  const opts = { maxWaitMs: WAIT_MS, reserve: RESERVE, noCache: true, anonRetry: false };
  for (const type of searchTypes(req, bases)) {
    const found = await trade.search(req.league, buildItemQuery(type, account), opts);
    const ids = (Array.isArray(found?.result) ? found.result : []).slice(0, PAGE);
    const hit = ids.length ? pickListing(await trade.fetchListings(ids, found.id, opts), req) : null;
    if (hit) return { ok: true, item: pickItem(hit.item) };
  }
  return { ok: false, error: 'not-found' };
}

// One load per request id, kept for good (errors too: nothing is retried by itself).
function createItemCache(load) {
  const byId = new Map();
  return {
    get(id, ...args) {
      if (!byId.has(id)) {
        byId.set(
          id,
          Promise.resolve()
            .then(() => load(...args))
            .catch(() => ({ ok: false, error: 'failed' })),
        );
      }
      return byId.get(id);
    },
    // Drops requests that left the card.
    keep(ids) {
      const live = new Set(ids);
      for (const id of [...byId.keys()]) if (!live.has(id)) byId.delete(id);
    },
    size: () => byId.size,
  };
}

module.exports = { pickItem, splitItem, searchTypes, buildItemQuery, pickListing, readRequestItem, createItemCache };
