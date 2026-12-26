'use strict';
// Pure trade request list (no Electron), so the rules can be tested.

const MAX_REQUESTS = 8;
// The same buyer sending the same whisper again only refreshes the request.
const SAME_REQUEST_MS = 10 * 60 * 1000;
// Old requests leave the card on their own.
const EXPIRE_MS = 60 * 60 * 1000;

function pruneExpired(list, now) {
  return list.filter((r) => now - r.at < EXPIRE_MS);
}

// null = empty card, nothing to wait for.
function msUntilExpiry(list, now) {
  if (!list.length) return null;
  return Math.max(0, Math.min(...list.map((r) => r.at + EXPIRE_MS - now)));
}

// Two of the same item (waystones, tablets) are two sales: the place in the stash tells them apart.
const samePlace = (a, b) => a.tab === b.tab && a.left === b.left && a.top === b.top;
const sameItem = (a, b) => a.player === b.player && a.item === b.item && samePlace(a, b);

// Over the limit, the oldest request of whoever has the most leaves: one buyer never pushes the others out.
function dropExtra(list) {
  if (list.length <= MAX_REQUESTS) return list;
  const count = (player) => list.filter((r) => r.player === player).length;
  const most = Math.max(...list.map((r) => count(r.player)));
  const drop = list.findLastIndex((r) => count(r.player) === most);
  return dropExtra(list.filter((_, i) => i !== drop));
}

// A repeat keeps its id and is not new (no second ding).
function addRequest(list, req, now, newId) {
  const same = list.find((r) => sameItem(r, req) && now - r.at < SAME_REQUEST_MS);
  const next = { ...req, id: same?.id ?? newId(), at: now };
  const rest = pruneExpired(list, now).filter((r) => r !== same);
  return { list: dropExtra([next, ...rest]), isNew: !same };
}

// Hotkeys answer the last buyer; {last} in F3 macros keeps whoever whispered last, trade or not.
function noteWhisper(last, player, isTrade) {
  return { any: player, trade: isTrade ? player : last.trade };
}

module.exports = { MAX_REQUESTS, EXPIRE_MS, pruneExpired, msUntilExpiry, addRequest, noteWhisper };
