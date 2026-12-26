'use strict';
// Purchases waiting for a rating, kept only on this computer (userData/vouch-reminders.json): remembering one never asks the server.
// Pure rules; services-ipc.cjs feeds them with replies it already gets.
const m = require('./services-model.cjs');

const DAY_MS = 24 * 60 * 60 * 1000;
// Same limits as the Worker: a request can be rated for 14 days, and a provider once every 30 by the same person.
const KEEP_MS = 14 * DAY_MS;
const RATED_MS = 30 * DAY_MS;
const MAX_KEPT = 200;
// Answers that will not change if the player tries again.
const FINAL_CODES = new Set(['already', 'not_found', 'self', 'banned']);

// owner: Discord id signed in now ('' = signed out). Items and ratings keep their own owner, so changing accounts loses nothing.
// skew: ms to add to this computer's clock to get the server's. Every date here is the server's.
const EMPTY = Object.freeze({ owner: '', items: [], rated: [], skew: 0 });
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
// A reply takes a moment and its date has no milliseconds.
const SKEW_MIN_MS = 10_000;
const past = (v, now) => (Number.isFinite(v) && v > 0 ? Math.min(v, now) : 0);

function cleanItem(raw, now) {
  if (!isObj(raw)) return null;
  const id = m.cleanId(raw.id);
  const createdAt = past(raw.createdAt, now);
  if (!id || !createdAt || !text(raw.character, 40)) return null;
  return {
    id,
    owner: text(raw.owner, 40),
    character: text(raw.character, 40),
    title: text(raw.title, 80),
    type: text(raw.type, 20),
    createdAt,
    // Asked again later: the reminder counts from the last time, the server's 14 days from the first.
    askedAt: Math.max(past(raw.askedAt, now), createdAt),
    // Rated or dismissed. It stays until it expires, so the history never brings it back.
    gone: raw.gone === true,
  };
}

// The file may be old, edited or damaged.
// latest: a date after it is brought back to it.
function clean(raw, now, latest = now) {
  const o = isObj(raw) ? raw : EMPTY;
  const items = (Array.isArray(o.items) ? o.items : []).map((x) => cleanItem(x, latest)).filter((x) => x && now - x.createdAt < KEEP_MS);
  const rated = (Array.isArray(o.rated) ? o.rated : [])
    .filter(isObj)
    .map((x) => ({ owner: text(x.owner, 40), character: text(x.character, 40), at: past(x.at, latest) }))
    .filter((x) => x.character && now - x.at < RATED_MS);
  return { owner: text(o.owner, 40), items: items.slice(0, MAX_KEPT), rated: rated.slice(0, MAX_KEPT), skew: skewIn(o) };
}

const skewIn = (o) => (Number.isFinite(o?.skew) ? o.skew : 0);

// date: header of a reply. null when it says nothing.
function skewOf(date, pcNow) {
  const diff = Date.parse(date ?? '') - pcNow;
  if (!Number.isFinite(diff)) return null;
  return Math.abs(diff) < SKEW_MIN_MS ? 0 : diff;
}

const withSkew = (state, skew) => (skew === null || (skew !== 0 && Math.abs(skew - state.skew) < SKEW_MIN_MS) || skew === state.skew ? state : { ...state, skew });

// The saved difference may be old (clock fixed since): nothing expires or moves unless both clocks agree.
const load = (raw, pcNow) => {
  const server = pcNow + skewIn(raw);
  return clean(raw, Math.min(pcNow, server), Math.max(pcNow, server));
};

const wasRated = (state, character) => state.rated.some((x) => x.owner === state.owner && x.character === character);

// request: cleaned reply of the server. type: category of the listing, for the picture ('' when unknown).
function add(state, request, type, now) {
  if (!request) return state;
  // Rated some time after it was asked: the request date is close enough and never moves.
  if (request.vouched) return finish(state, request.id, request.character, past(request.createdAt, now));
  if (state.items.some((x) => x.id === request.id) || wasRated(state, request.character)) return state;
  const item = cleanItem({ ...request, type, owner: state.owner }, now);
  return item ? clean({ ...state, items: [item, ...state.items] }, now) : state;
}

// The player just asked. The server gives the same request back for 14 days, so one dismissed before counts again from now.
function ask(state, request, type, now) {
  const old = request && !request.vouched && state.items.find((x) => x.id === request.id);
  if (!old?.gone || wasRated(state, old.character)) return add(state, request, type, now);
  return { ...state, items: state.items.map((x) => (x === old ? { ...x, askedAt: now, gone: false } : x)) };
}

// The History reply: brings in what was asked on Discord and takes out what was rated there.
function sync(state, requests, now) {
  return requests.reduce((s, r) => add(s, r, '', now), state);
}

const dismiss = (state, id) => ({ ...state, items: state.items.map((x) => (x.id === id ? { ...x, gone: true } : x)) });

// Rated: the other requests to the same person go too, the server would refuse them.
function finish(state, id, character, at) {
  const who = character || state.items.find((x) => x.id === id)?.character || '';
  const known = state.rated.find((x) => x.owner === state.owner && x.character === who);
  const items = state.items.map((x) => (x.id === id || (who && x.owner === state.owner && x.character === who) ? { ...x, gone: true } : x));
  if (!who || (known && known.at >= at)) return { ...state, items };
  return { ...state, items, rated: [{ owner: state.owner, character: who, at }, ...state.rated.filter((x) => x !== known)] };
}

// Signed in: takes what was asked before the account was known.
function signIn(state, owner) {
  if (!owner || state.owner === owner) return state;
  const adopt = (x) => (x.owner ? x : { ...x, owner });
  return { ...state, owner, items: state.items.map(adopt), rated: state.rated.map(adopt) };
}

const signOut = (state) => (state.owner ? { ...state, owner: '' } : state);

const open = (state, now) =>
  state.items
    .filter((x) => !x.gone && x.owner === state.owner && now - x.createdAt < KEEP_MS)
    .map(({ id, character, title, type, createdAt, askedAt }) => ({ id, character, title, type, askedAt, until: createdAt + KEEP_MS }));

// For the page, which only knows this computer's clock.
const forPc = (state, pcNow) => open(state, pcNow + state.skew).map((x) => ({ ...x, askedAt: x.askedAt - state.skew, until: x.until - state.skew }));

module.exports = { EMPTY, FINAL_CODES, skewOf, withSkew, load, forPc, clean, add, ask, sync, dismiss, finish, signIn, signOut, open };
