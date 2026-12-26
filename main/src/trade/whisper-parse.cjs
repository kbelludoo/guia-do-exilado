'use strict';
// Pure (scripts/test-trade-requests.mjs): incoming whispers from the Client.txt and the chat lines the request card sends.

// Anchored on the first "]" like the other log lines; "@To" (our own whispers) never matches.
// "@From" and "@De" were seen in a real log; the other words are the game's own translations and still need a real line.
const RE_FROM = /^[^\]]*\] @(?:From|De|Von|От кого|จาก|來自|발신) (?:<([^>]{1,40})> )?([^\s:<>@]{2,40}): (.*)$/;

// Trade site whispers (English, item and bulk).
const RE_ITEM_EN = /^Hi, I would like to buy your (?<item>.+) listed for (?<price>.+) in (?<league>.+) \(stash tab "(?<tab>.*)"; position: left (?<left>\d+), top (?<top>\d+)\)(?<note>.+)?$/;
const RE_ITEM_EN_NOPRICE = /^Hi, I would like to buy your (?<item>.+) in (?<league>.+) \(stash tab "(?<tab>.*)"; position: left (?<left>\d+), top (?<top>\d+)\)(?<note>.+)?$/;
// Real PoE 2 bulk whispers end at the league name, with no period.
const RE_BULK_EN = /^Hi, I'd like to buy your (?<item>.+) for my (?<price>.+) in (?<league>[^.]+?)(?:\.(?<note>.+)?)?$/;
// Real line from 21/12/2026.
const RE_ITEM_PT = /^Olá, eu gostaria de comprar seu (?<item>.+) listado por (?<price>.+) na (?<league>.+) \(aba do baú: "(?<tab>.*)"; posição: esquerda (?<left>\d+), topo (?<top>\d+)\)(?<note>.+)?$/;
// Not seen in a real PoE 2 log yet (checked = false).
const RE_ITEM_PT_NOPRICE = /^Olá, eu gostaria de comprar seu (?<item>.+) na (?<league>.+) \(aba do baú: "(?<tab>.*)"; posição: esquerda (?<left>\d+), topo (?<top>\d+)\)(?<note>.+)?$/;
const RE_ITEM_PT_OLD = /^Olá, eu gostaria de comprar o seu item (?<item>.+) listado por (?<price>.+) na (?<league>.+) \(aba do baú: "(?<tab>.*)"; posição: esquerda (?<left>\d+), topo (?<top>\d+)\)(?<note>.+)?$/;

const FORMATS = [
  { re: RE_ITEM_EN, kind: 'item', lang: 'en', checked: true },
  { re: RE_ITEM_EN_NOPRICE, kind: 'item', lang: 'en', checked: true },
  { re: RE_BULK_EN, kind: 'bulk', lang: 'en', checked: true },
  { re: RE_ITEM_PT, kind: 'item', lang: 'pt', checked: true },
  { re: RE_ITEM_PT_NOPRICE, kind: 'item', lang: 'pt', checked: false },
  { re: RE_ITEM_PT_OLD, kind: 'item', lang: 'pt', checked: false },
];

const MAX_TEXT = 200;
// Character names: letters (with their combining marks, as in Thai), digits and underscore; no spaces, so no extra command can ride along.
const NAME_RE = /^[\p{L}\p{M}\p{N}_]{2,40}$/u;

const clip = (s, n = MAX_TEXT) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);

function parseWhisperLine(line) {
  const m = RE_FROM.exec(String(line || ''));
  if (!m || !NAME_RE.test(m[2])) return null;
  return { player: m[2], guild: m[1] ? clip(m[1], 40) : '', text: clip(m[3], 600) };
}

// "8 divine", "1.5 exalted", "40 Exalted Orb".
function parsePrice(text) {
  const m = /^(\d+(?:[.,]\d+)?)\s+(.+)$/.exec(clip(text, 80));
  if (!m) return null;
  const amount = Number(m[1].replace(',', '.'));
  return Number.isFinite(amount) ? { amount, currency: m[2].trim() } : null;
}

function parseTradeMessage(text) {
  const t = clip(text, 600);
  for (const f of FORMATS) {
    const g = f.re.exec(t)?.groups;
    if (!g) continue;
    const priceText = clip(g.price, 80);
    return {
      kind: f.kind,
      lang: f.lang,
      checked: f.checked,
      item: clip(g.item, 120),
      priceText,
      price: priceText ? parsePrice(priceText) : null,
      league: clip(g.league, 60),
      tab: g.tab !== undefined ? clip(g.tab, 60) : '',
      left: g.left !== undefined ? Number(g.left) : null,
      top: g.top !== undefined ? Number(g.top) : null,
      note: clip(g.note),
    };
  }
  return null;
}

// One action = one chat line; null when the name or the reply is not usable.
function buildCommand(action, player, replyText = '') {
  if (!NAME_RE.test(String(player || ''))) return null;
  switch (action) {
    case 'invite':
      return `/invite ${player}`;
    case 'trade':
      return `/tradewith ${player}`;
    case 'kick':
      return `/kick ${player}`;
    case 'hideout':
      return `/hideout ${player}`;
    case 'wait':
    case 'thanks': {
      const reply = clip(replyText, MAX_TEXT);
      return reply ? `@${player} ${reply}` : null;
    }
    default:
      return null;
  }
}

// F3 macros may use {last} for the player who whispered last; without one the macro sends nothing.
function fillLastWhisper(command, player) {
  const cmd = String(command || '');
  if (!cmd.includes('{last}')) return cmd;
  return NAME_RE.test(String(player || '')) ? cmd.split('{last}').join(player) : null;
}

module.exports = { parseWhisperLine, parseTradeMessage, parsePrice, buildCommand, fillLastWhisper };
