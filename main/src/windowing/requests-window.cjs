'use strict';
// Trade requests card over the game. Never takes focus and shows only while PoE2 is in front; nothing is read from the screen.
const { BrowserWindow, ipcMain } = require('electron');
const { foregroundInfo } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { applyZoom, kindZoom } = require('./zoom.cjs');
const { placeOnGame } = require('./game-place.cjs');
const overlays = require('./overlays.cjs');
const overlayDrag = require('./overlay-drag.cjs');

const KIND = 'tradeRequests';
const SIZE_KIND = 'treq';
const READY_SELECTOR = '.treq-card';
// Top centre of the game's panel area (the 16:9 part on an ultrawide screen).
const PLACE_FX = 0.5;
const PLACE_FY = 0.02;
const MIN_SIZE = 80;
const MAX_SIZE = 1200;
// After a failed start the focus poll would retry (and log) every tick.
const RETRY_MS = 30_000;
const cardState = { visible: false, booting: false, failedAt: 0, width: 412, height: 150, payload: null, pendingDing: false };

function createRequestsWindow() {
  overlayDrag.unpin(KIND); // a pin from a previous session does not carry over
  shared.treqWin = new BrowserWindow({
    width: cardState.width,
    height: cardState.height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    // The sound plays before the player ever clicks this window.
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  shared.treqWin.setAlwaysOnTop(true, 'screen-saver');
  // Own origin: Chromium zoom is per origin.
  shared.treqWin.loadURL(overlays.overlayUrl('trade-requests-card', 'treq'));
  shared.treqWin.webContents.on('did-finish-load', () => {
    applyZoom(shared.treqWin);
    sendCard(false);
  });
  shared.treqWin.on('closed', () => {
    shared.treqWin = null;
    cardState.visible = false;
  });
}

function sendCard(ding) {
  if (cardState.payload) overlays.send(shared.treqWin, 'treq:card', { ...cardState.payload, ding: !!ding });
}

function wanted() {
  return shared.config?.tradeRequests?.card !== false && !!cardState.payload?.requests?.length;
}

function windowSize() {
  const z = kindZoom(SIZE_KIND);
  return { width: Math.round(cardState.width * z), height: Math.round(cardState.height * z) };
}

function placeRequestsWindow() {
  const size = windowSize();
  const saved = overlayDrag.savedPos(KIND);
  if (saved) return shared.treqWin.setBounds(overlayDrag.clampToScreen(saved.x, saved.y, size.width, size.height));
  placeOnGame(shared.treqWin, { fx: PLACE_FX, fy: PLACE_FY, anchor: 'top', ...size });
}

const drag = overlayDrag.createWindowDrag({ getWin: () => shared.treqWin, onMoved: (b) => overlayDrag.savePos(KIND, b) });

async function showCard() {
  if (cardState.booting) return;
  if (Date.now() - cardState.failedAt < RETRY_MS) {
    cardState.pendingDing = false;
    return;
  }
  if (!shared.treqWin || !shared.treqWin.__ready) {
    cardState.booting = true;
    let ok = false;
    try {
      if (!shared.treqWin) createRequestsWindow();
      ok = await overlays.whenOverlayReady(shared.treqWin, READY_SELECTOR);
    } finally {
      cardState.booting = false;
    }
    if (!ok || !shared.treqWin || shared.treqWin.isDestroyed()) {
      cardState.failedAt = Date.now();
      cardState.pendingDing = false;
      return dlog('pedidos de compra: card não abriu', { pronto: ok });
    }
  }
  if (!wanted() || !foregroundInfo().poeFocused) {
    cardState.pendingDing = false;
    return;
  }
  sendCard(cardState.pendingDing);
  cardState.pendingDing = false;
  if (cardState.visible) return;
  placeRequestsWindow();
  shared.treqWin.showInactive();
  cardState.visible = true;
}

function hideCard() {
  if (!cardState.visible) return;
  cardState.visible = false;
  drag.cancel();
  // Lazy: price-tip.cjs loads the price window, which is not needed to hide the card.
  require('./price-tip.cjs').hideTreqTip();
  if (shared.treqWin && !shared.treqWin.isDestroyed()) shared.treqWin.hide();
}

// Called on every focus poll and on every change: shows or hides the card to match.
function syncRequestsCard(focused = !!foregroundInfo().poeFocused) {
  if (focused && wanted()) {
    if (!cardState.visible) void showCard().catch((err) => dlog('pedidos de compra: card falhou', { msg: err.message }));
    return;
  }
  // A ding for a card that is not shown now must not play when it shows later.
  cardState.pendingDing = false;
  hideCard();
}

// payload: { requests, sound }. ding = a new request just arrived with the game in front.
function updateRequestsCard(payload, { ding = false } = {}) {
  cardState.payload = payload;
  if (ding && foregroundInfo().poeFocused) cardState.pendingDing = true;
  if (cardState.visible) {
    sendCard(cardState.pendingDing);
    cardState.pendingDing = false;
  }
  syncRequestsCard();
}

function setRequestsGameFocus(focused) {
  syncRequestsCard(!!focused);
}

function isRequestsOpen() {
  return cardState.visible;
}

function resizeRequestsWindow() {
  if (!shared.treqWin || shared.treqWin.isDestroyed()) return;
  applyZoom(shared.treqWin);
  if (cardState.visible) placeRequestsWindow();
}

const fromCard = (e) => !!shared.treqWin && !shared.treqWin.isDestroyed() && e.sender === shared.treqWin.webContents;

function registerRequestsWindowIpc({ onClose }) {
  ipcMain.on('treq:card-close', (e) => {
    if (!fromCard(e)) return;
    onClose();
    hideCard();
    overlayDrag.unpin(KIND);
  });
  ipcMain.on('treq:card-drag-start', (e) => fromCard(e) && drag.start());
  ipcMain.on('treq:card-drag-end', (e) => fromCard(e) && drag.end());
  ipcMain.on('treq:card-pin', (e, on) => fromCard(e) && overlayDrag.setPinned(KIND, on));
  ipcMain.on('treq:card-size', (e, width, height) => {
    if (!fromCard(e)) return;
    cardState.width = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number(width) || cardState.width)));
    cardState.height = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number(height) || cardState.height)));
    if (!shared.treqWin || shared.treqWin.isDestroyed() || drag.isDragging()) return;
    if (cardState.visible) placeRequestsWindow();
    else {
      const b = shared.treqWin.getBounds();
      shared.treqWin.setBounds({ x: b.x, y: b.y, ...windowSize() });
    }
  });
}

Object.assign(exports, { updateRequestsCard, syncRequestsCard, setRequestsGameFocus, isRequestsOpen, resizeRequestsWindow, registerRequestsWindowIpc });
