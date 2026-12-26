'use strict';
// Trade requests: whispers read from the Client.txt become a card over the game and a Windows notification.
// One click or key = one chat line, only with PoE2 in front (chat.cjs); nothing is sent by itself.
const fs = require('node:fs');
const path = require('node:path');
const { ipcMain } = require('electron');
const { foregroundInfo, focusGameWindow } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { tr } = require('../app/lang.cjs');
const { notify } = require('../app/notify.cjs');
const { RENDERER_DIR } = require('../app/constants.cjs');
const chat = require('../shortcuts/chat.cjs');
const requestsWindow = require('../windowing/requests-window.cjs');
const { parseTradeMessage, buildCommand, fillLastWhisper } = require('./whisper-parse.cjs');
const { pruneExpired, msUntilExpiry, addRequest, noteWhisper } = require('./request-list.cjs');
const { readRequestItem, createItemCache } = require('./request-item.cjs');
const { cleanAccount } = require('../patrimony/patrimony.cjs');

// A double click must not send the line twice.
const CLICK_LOCK_MS = 700;
const CARD_ACTIONS = new Set(['invite', 'wait', 'trade', 'thanks', 'kick']);
const KEY_ACTIONS = new Set(['invite', 'trade', 'hideout', 'thanks']);
// The expiry timer fires a little late so the oldest request is surely past its hour.
const EXPIRY_SLACK_MS = 1000;

let requests = [];
let lastWhisper = { any: '', trade: '' };
let seq = 0;
let lockUntil = 0;
let expiryTimer = null;
// English base -> Portuguese, from the app's own data. Without it only names that are already an English base are found.
let bases = null;
function baseNames() {
  if (bases) return bases;
  try {
    bases = JSON.parse(fs.readFileSync(path.join(RENDERER_DIR, 'data', 'names-pt.json'), 'utf8')).bases ?? {};
  } catch (err) {
    dlog('pedidos de compra: bases não lidas', { msg: err.message });
    bases = {};
  }
  return bases;
}
// The hover box reads the seller's listing once per request.
const items = createItemCache((req, account) =>
  readRequestItem({ trade: shared.trade, req, account, bases: baseNames() }).catch((err) => {
    dlog('pedidos de compra: item não lido', { msg: err.message });
    return { ok: false, error: 'failed' };
  }),
);

const cfg = () => shared.config?.tradeRequests || {};

function replyText(action) {
  const c = cfg();
  if (action === 'wait') return String(c.waitText || '').trim() || tr('um minuto, já te chamo', "one minute, I'll invite you");
  if (action === 'thanks') return String(c.thanksText || '').trim() || tr('valeu, boa sorte!', 'thanks, good luck!');
  return '';
}

function payload() {
  return { requests, sound: cfg().sound !== false };
}

// Runs only while the card has requests, so old ones leave even without new whispers.
function scheduleExpiry() {
  clearTimeout(expiryTimer);
  expiryTimer = null;
  const wait = msUntilExpiry(requests, Date.now());
  if (wait === null) return;
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    push();
  }, wait + EXPIRY_SLACK_MS);
  expiryTimer.unref?.();
}

function push({ ding = false } = {}) {
  requests = pruneExpired(requests, Date.now());
  items.keep(requests.map((r) => r.id));
  requestsWindow.updateRequestsCard(payload(), { ding });
  scheduleExpiry();
}

// Same names as the app's own icons (icons/ninja); missing ones just show no image.
function currencyIconPath(currency) {
  const id = String(currency || '').toLowerCase().replace(/ orb$/, '').replace(/[^a-z-]/g, '');
  if (!id || !RENDERER_DIR) return undefined;
  const file = path.join(RENDERER_DIR, 'icons', 'ninja', `currency-${id}.png`);
  return fs.existsSync(file) ? file : undefined;
}

function notifyRequest(req) {
  if (cfg().notify === false) return;
  const price = req.priceText ? tr(` por ${req.priceText}`, ` for ${req.priceText}`) : '';
  const notice = {
    title: tr('Pedido de compra', 'Trade request'),
    body: tr(`${req.player} quer ${req.item}${price}`, `${req.player} wants ${req.item}${price}`),
    silent: cfg().sound === false,
    icon: currencyIconPath(req.price?.currency),
  };
  // A click on the notice is the player asking for the game.
  notify(notice, focusGameWindow);
}

function onWhisper(ev) {
  if (!ev || ev.initial || !ev.player) return;
  const trade = parseTradeMessage(ev.text);
  lastWhisper = noteWhisper(lastWhisper, ev.player, !!trade);
  if (!trade) return;
  const added = addRequest(requests, { ...trade, player: ev.player, guild: ev.guild || '' }, Date.now(), () => `r${++seq}`);
  requests = added.list;
  dlog('pedido de compra', { tipo: trade.kind, idioma: trade.lang, conferido: trade.checked });
  if (!foregroundInfo().poeFocused) notifyRequest(added.list[0]);
  push({ ding: cfg().sound !== false && added.isNew });
}

async function send(command, heldAccelerator = '') {
  if (!command || Date.now() < lockUntil) return 'busy';
  if (!foregroundInfo().poeFocused) return 'no-game';
  lockUntil = Date.now() + CLICK_LOCK_MS;
  const sent = await chat.sendChatCommand(command, heldAccelerator).catch((err) => {
    dlog('pedidos de compra: erro', { msg: err.message });
    return false;
  });
  if (!sent) lockUntil = 0;
  return sent ? 'sent' : 'failed';
}

function remove(id) {
  requests = requests.filter((r) => r.id !== id);
  push();
}

async function cardAction(id, action) {
  const req = requests.find((r) => r.id === id);
  if (!req) return { ok: false, error: 'gone' };
  if (action === 'sold') {
    remove(id);
    return { ok: true };
  }
  if (!CARD_ACTIONS.has(action)) return { ok: false, error: 'invalid' };
  const r = await send(buildCommand(action, req.player, replyText(action)));
  return r === 'sent' ? { ok: true } : { ok: false, error: r };
}

// Hotkeys: the last buyer (last trade request whisper), so a friend's chat in between does not steal the key.
function lastWhisperAction(action, heldAccelerator) {
  if (!KEY_ACTIONS.has(action)) return;
  if (!lastWhisper.trade) return dlog('último comprador: nenhum pedido ainda');
  void send(buildCommand(action, lastWhisper.trade, replyText(action)), heldAccelerator);
}

// F3 macros: "{last}" becomes whoever whispered last (any whisper); null = nobody yet, nothing is sent.
function withLastWhisper(command) {
  return fillLastWhisper(command, lastWhisper.any);
}

async function requestItem(id) {
  const req = requests.find((r) => r.id === id);
  if (!req) return { ok: false, error: 'gone' };
  // Not kept: the player may set the account and hover again.
  const account = cleanAccount(shared.config?.price?.accountName);
  if (!account) return { ok: false, error: 'account' };
  if (!shared.trade) return { ok: false, error: 'failed' };
  return items.get(id, req, account);
}

function registerTradeRequestsIpc() {
  ipcMain.handle('treq:item', (e, id) => {
    if (!shared.treqWin || shared.treqWin.isDestroyed() || e.sender !== shared.treqWin.webContents) return { ok: false, error: 'invalid' };
    return requestItem(String(id ?? '').slice(0, 20));
  });
  ipcMain.handle('treq:act', async (e, id, action) => {
    // The buttons live only on the card: no other app page sends chat lines for a buyer.
    if (!shared.treqWin || shared.treqWin.isDestroyed() || e.sender !== shared.treqWin.webContents) return { ok: false, error: 'invalid' };
    try {
      return await cardAction(String(id ?? '').slice(0, 20), String(action ?? ''));
    } catch (err) {
      dlog('pedidos de compra: erro', { msg: err.message });
      return { ok: false, error: 'failed' };
    }
  });
  requestsWindow.registerRequestsWindowIpc({
    onClose: () => {
      requests = [];
      push();
    },
  });
}

// Card turned on or off in Settings.
function tradeRequestsConfigChanged() {
  push();
}

Object.assign(exports, { registerTradeRequestsIpc, onWhisper, lastWhisperAction, withLastWhisper, tradeRequestsConfigChanged });
