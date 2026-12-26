'use strict';
// One click = one search; nothing is sent unless the game gets the focus.
const { clipboard, ipcMain } = require('electron');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { foregroundInfo, focusGameWindow, sendCtrlTap } = require('../app/win32.cjs');
const chat = require('../shortcuts/chat.cjs');
const mainWindow = require('../windowing/main-window.cjs');

// Same limit as web/anoints/anoint-logic.ts.
const SEARCH_MAX = 250;
// Same waits as the F6 menu (tested in game).
const PASTE_WAIT_BEFORE_FIND = 15;
const PASTE_WAIT_BEFORE_PASTE = 45;
/** The game just came to the front: a short pause so it takes keys again. */
const FOCUS_SETTLE_MS = 80;
const FOCUS_WAIT_MS = 1500;
const FOCUS_POLL_MS = 50;
/** A double click does not paste twice. */
const CLICK_GAP_MS = 800;

let lastSearchAt = 0;
let searching = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function bringGame() {
  if (foregroundInfo().poeFocused) return true;
  if (shared.overGame) mainWindow.hideMain();
  else focusGameWindow();
  const until = Date.now() + FOCUS_WAIT_MS;
  let retried = false;
  while (Date.now() < until && !foregroundInfo().poeFocused) {
    await sleep(FOCUS_POLL_MS);
    if (!retried && Date.now() > until - FOCUS_WAIT_MS / 2) {
      retried = true;
      focusGameWindow();
    }
  }
  if (!foregroundInfo().poeFocused) return false;
  await sleep(FOCUS_SETTLE_MS);
  return true;
}

async function searchInGame(text) {
  if (typeof text !== 'string' || !text || text.length > SEARCH_MAX || /[\u0000-\u001f\u007f]/.test(text)) return { ok: false, reason: 'invalid' };
  if (searching || Date.now() - lastSearchAt < CLICK_GAP_MS) return { ok: false, reason: 'busy' };
  searching = true;
  lastSearchAt = Date.now();
  try {
    return await pasteSearch(text);
  } finally {
    searching = false;
    lastSearchAt = Date.now();
  }
}

async function pasteSearch(text) {
  // Our own copy must not be read as an item, and a chat message sent just before must not put its old clipboard back.
  shared.suppressClipUntil = Date.now() + 2000;
  chat.cancelClipRestore();
  try {
    await clipboard.writeText(text);
  } catch (err) {
    dlog('unções: erro ao copiar', String(err?.message || err));
    return { ok: false, reason: 'copy-failed' };
  }
  if (!(await bringGame())) {
    dlog('unções: jogo não veio para frente');
    return { ok: false, reason: 'no-game' };
  }
  // The game focus is checked again before each key, so keys never go to another window.
  await sleep(PASTE_WAIT_BEFORE_FIND);
  if (!foregroundInfo().poeFocused) return lostGame();
  sendCtrlTap(0x46);
  await sleep(PASTE_WAIT_BEFORE_PASTE);
  if (!foregroundInfo().poeFocused) return lostGame();
  sendCtrlTap(0x56);
  dlog('unções: busca colada no jogo');
  return { ok: true };
}

function lostGame() {
  dlog('unções: jogo perdeu o foco antes de colar');
  return { ok: false, reason: 'no-game' };
}

function registerAnointsIpc() {
  ipcMain.handle('anoints:search', (_e, text) => searchInGame(text));
}

Object.assign(exports, { registerAnointsIpc, searchInGame, bringGame });
