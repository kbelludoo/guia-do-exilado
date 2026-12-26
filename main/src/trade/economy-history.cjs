'use strict';
// Reads the hourly Currency Exchange summary that the status repo's GitHub Action publishes.
// Only when the player opens the tab or clicks Refresh: no timer, no Worker, nothing sent but the league name in the address.
const { net } = require('electron');

const BASE = 'https://raw.githubusercontent.com/zahduk/guia-do-exilado-status/economy/';
const TIMEOUT_MS = 20000;
const MAX_BYTES = 8 * 1024 * 1024;
// Reopening the tab within this time reuses the copy in memory; Refresh always asks again.
const KEEP_MS = 10 * 60 * 1000;
const MAX_CACHED = 8;
const MAX_SLUG = 80;

const cache = new Map();

function remember(slug, value) {
  cache.delete(slug);
  cache.set(slug, { at: Date.now(), value });
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
}

// Stops reading as soon as the body passes the cap, so a huge reply never sits whole in memory.
async function readCapped(res, max = MAX_BYTES) {
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > max) throw new Error('file too large');
  if (!res.body?.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > max) throw new Error('file too large');
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error('file too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

const leagueSlug = (league) =>
  String(league)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const nums = (a, max) => (Array.isArray(a) ? a.slice(0, max).map(num) : []);
const VERDICTS = new Set(['strong', 'watch', 'steady', 'falling', 'risky']);

// Only known fields with the right types reach the screen.
function clean(raw, league) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1 || !Array.isArray(raw.items)) return null;
  const items = raw.items.slice(0, 3000).map((i) => ({
    id: str(i?.id),
    n: str(i?.n, 120),
    c: str(i?.c, 40),
    img: /^https:\/\/(web\.poecdn\.com|assets\.poe\.ninja)\//.test(i?.img) ? str(i.img, 400) : '',
    p: num(i?.p) ?? 0,
    c24: num(i?.c24),
    c7: num(i?.c7),
    c30: num(i?.c30),
    vh: num(i?.vh) ?? 0,
    vx: num(i?.vx) ?? 0,
    s: nums(i?.s, 60),
    sv: nums(i?.sv, 60).map((x) => x ?? 0),
    score: num(i?.score) ?? 0,
    verdict: VERDICTS.has(i?.verdict) ? i.verdict : 'steady',
    conf: num(i?.conf) ?? 1,
    up: num(i?.up) ?? 0,
    refs: num(i?.refs) ?? 0,
  }));
  const pairs = (Array.isArray(raw.pairs) ? raw.pairs : []).slice(0, 200).map((p) => ({
    item: str(p?.item),
    cur: str(p?.cur),
    buy: num(p?.buy) ?? 0,
    sell: num(p?.sell) ?? 0,
    m: num(p?.m) ?? 0,
    vh: num(p?.vh) ?? 0,
    vx: num(p?.vx) ?? 0,
    hits: num(p?.hits) ?? 0,
    seen: num(p?.seen) ?? 0,
    conf: num(p?.conf) ?? 1,
  }));
  const loops = (Array.isArray(raw.loops) ? raw.loops : []).slice(0, 50).map((l) => ({
    steps: (Array.isArray(l?.steps) ? l.steps : []).slice(0, 6).map((s) => str(s)),
    amounts: nums(l?.amounts, 6).map((x) => x ?? 0),
    gain: num(l?.gain) ?? 0,
    conf: num(l?.conf) ?? 1,
  }));
  return { v: 1, league: str(raw.league) || league, hour: num(raw.hour) ?? 0, updated: str(raw.updated, 40), div: num(raw.div), chaos: num(raw.chaos), items, pairs, loops };
}

// null = the file does not exist yet (Action not published or league without data).
async function economyHistory(league, force = false) {
  const slug = leagueSlug(league);
  if (!slug || slug.length > MAX_SLUG) return null;
  const hit = cache.get(slug);
  if (hit && !force && Date.now() - hit.at < KEEP_MS) return hit.value;
  const res = await net.fetch(BASE + slug + '.json', { headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) {
    remember(slug, null);
    return null;
  }
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const value = clean(JSON.parse(await readCapped(res)), league);
  remember(slug, value);
  return value;
}

module.exports = { economyHistory, leagueSlug, clean, readCapped };
