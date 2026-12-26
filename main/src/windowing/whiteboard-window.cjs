'use strict';
// Drawing layer over the game. Nothing is read from the screen; Ctrl+Z, Ctrl+Y and Esc are only read, never taken from the game.
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, screen, ipcMain, nativeImage } = require('electron');
const { foregroundInfo, isKeyDown, vkOf } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { tr } = require('../app/lang.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { applyZoom } = require('./zoom.cjs');
const { gameBounds } = require('./game-place.cjs');
const overlays = require('./overlays.cjs');
const overlayExclusive = require('./overlay-exclusive.cjs');
const { showOverlay, hideOverlay } = require('./overlay-show.cjs');
const { escHandledByGuide } = require('../shortcuts/guide-keys.cjs');
const { cleanPrefs, decodePng, pngSizeOk, pngFileName } = require('../whiteboard/whiteboard-data.cjs');

// play = clicks go to the game except on the toolbar; away = hidden while the game is not in front.
const wbState = { visible: false, away: false, booting: false, play: false, rects: [], hit: false, timer: null, stopKeys: null, boundsAt: 0, lastGame: '', saveTimer: null, pngAt: 0 };

const VK_CONTROL = 0x11;
const VK_ESCAPE = 0x1b;
const VK_LBUTTON = 0x01;
const BOUNDS_MS = 500;
const MAX_RECTS = 10;
const HIT_MARGIN = 8;
const HIT_NEAR_MS = 10;
const HIT_FAR_MS = 50;
const NEAR = 200;
const SAVE_MS = 400;
const SAME_NAME_TRIES = 20;
const PNG_GAP_MS = 2000;
// Larger than any game window (8K); a bigger picture did not come from the board.
const MAX_PNG_SIDE = 8192;

function createWhiteboardWindow() {
  shared.whiteboardWin = new BrowserWindow({
    width: 800,
    height: 600,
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
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  shared.whiteboardWin.setAlwaysOnTop(true, 'screen-saver');
  shared.whiteboardWin.setIgnoreMouseEvents(true);
  // Own origin: Chromium zoom is per origin.
  shared.whiteboardWin.loadURL(overlays.overlayUrl('whiteboard', 'whiteboard'));
  shared.whiteboardWin.webContents.on('did-finish-load', () => applyZoom(shared.whiteboardWin));
  shared.whiteboardWin.on('closed', () => {
    shared.whiteboardWin = null;
    wbState.visible = false;
    wbState.away = false;
    stopLoop();
    stopKeys();
  });
}

function boardBounds() {
  const game = gameBounds();
  if (game && game.width > 0 && game.height > 0) return game;
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
}

function fitToGame(force) {
  const b = boardBounds();
  const key = [b.x, b.y, b.width, b.height].map((n) => Math.round(n)).join(',');
  if (!force && key === wbState.lastGame) return;
  wbState.lastGame = key;
  shared.whiteboardWin.setBounds(b);
}

function setPlay(play) {
  const win = shared.whiteboardWin;
  wbState.play = play;
  wbState.hit = false;
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(play);
  overlays.send(win, 'whiteboard:mode', { play });
}

function isDrawing() {
  return wbState.visible && !wbState.away && !wbState.play;
}

function keysActive() {
  return isDrawing() && !!shared.lastFg?.poeFocused;
}

// Esc is left to the Guide's hold key when that one is Esc (its quick tap already switches to play mode).
function onKey(name) {
  if (name === 'esc') {
    if (!escHandledByGuide()) setPlay(true);
    return;
  }
  if (!isKeyDown(VK_CONTROL)) return;
  overlays.send(shared.whiteboardWin, 'whiteboard:key', name);
}

function startKeys() {
  if (wbState.stopKeys) return;
  wbState.stopKeys = overlayExclusive.watchKeyPresses({ undo: vkOf('Z'), redo: vkOf('Y'), esc: VK_ESCAPE }, keysActive, onKey);
}

function stopKeys() {
  wbState.stopKeys?.();
  wbState.stopKeys = null;
}

function followGame() {
  const now = Date.now();
  if (now - wbState.boundsAt < BOUNDS_MS) return;
  wbState.boundsAt = now;
  fitToGame(false);
}

// Play mode: the mouse is taken only over the toolbar, every other click goes to the game.
function tick() {
  const win = shared.whiteboardWin;
  if (!win || win.isDestroyed() || !win.isVisible()) return HIT_FAR_MS;
  followGame();
  if (!wbState.play || !wbState.rects.length) return HIT_FAR_MS;
  const p = screen.getCursorScreenPoint();
  const b = win.getBounds();
  const z = win.webContents.getZoomFactor();
  const box = (r, m) => ({ x1: b.x + r.x * z - m, y1: b.y + r.y * z - m, x2: b.x + (r.x + r.w) * z + m, y2: b.y + (r.y + r.h) * z + m });
  const inBox = (q) => p.x >= q.x1 && p.x <= q.x2 && p.y >= q.y1 && p.y <= q.y2;
  const near = wbState.rects.some((r) => inBox(box(r, NEAR)));
  const inside = wbState.rects.some((r) => inBox(box(r, HIT_MARGIN)));
  // Dragging the toolbar may leave it for a moment: keep the mouse until the button is let go.
  if (!inside && wbState.hit && isKeyDown(VK_LBUTTON)) return HIT_NEAR_MS;
  if (inside !== wbState.hit) {
    wbState.hit = inside;
    win.setIgnoreMouseEvents(!inside);
  }
  return near ? HIT_NEAR_MS : HIT_FAR_MS;
}

function startLoop() {
  if (wbState.timer) return;
  const loop = () => {
    if (!wbState.visible || wbState.away) return void (wbState.timer = null);
    wbState.timer = setTimeout(loop, tick());
  };
  loop();
}

function stopLoop() {
  if (wbState.timer) clearTimeout(wbState.timer);
  wbState.timer = null;
}

function enabled() {
  return shared.config?.whiteboard?.enabled !== false;
}

async function openWhiteboard() {
  if (wbState.booting) return dlog('lousa: tecla ignorada', { motivo: 'abrindo' });
  if (!enabled()) return dlog('lousa: tecla ignorada', { motivo: 'desligada' });
  if (!foregroundInfo().poeFocused) return dlog('lousa: tecla ignorada', { motivo: 'jogo sem foco' });
  if (!shared.whiteboardWin || !shared.whiteboardWin.__ready) {
    wbState.booting = true;
    let ok = false;
    try {
      if (!shared.whiteboardWin) createWhiteboardWindow();
      ok = await overlays.whenOverlayReady(shared.whiteboardWin, '.wb-root');
    } finally {
      wbState.booting = false;
    }
    if (!ok || !shared.whiteboardWin || !foregroundInfo().poeFocused) return dlog('lousa: janela não abriu', { pronto: ok });
  }
  const win = shared.whiteboardWin;
  fitToGame(true);
  applyZoom(win);
  wbState.visible = true;
  wbState.away = false;
  setPlay(false);
  overlays.send(win, 'whiteboard:show', { play: false });
  showOverlay(win);
  startKeys();
  startLoop();
  dlog('lousa: aberta');
}

// The drawing stays in the page: opening again shows it until the player clears it.
function closeWhiteboard() {
  if (!wbState.visible) return;
  wbState.visible = false;
  wbState.away = false;
  stopKeys();
  stopLoop();
  hideOverlay(shared.whiteboardWin);
  dlog('lousa: fechada');
}

function toggleWhiteboard() {
  if (wbState.visible) return closeWhiteboard();
  openWhiteboard().catch((err) => dlog('lousa: erro', { msg: err.message }));
}

// Never drawn over another program; it comes back in play mode so the first click reaches the game.
function setWhiteboardGameFocus(focused) {
  const win = shared.whiteboardWin;
  if (!wbState.visible || !win || win.isDestroyed()) return;
  if (!enabled()) return closeWhiteboard();
  if (!focused && !wbState.away) {
    wbState.away = true;
    stopLoop();
    hideOverlay(win);
  } else if (focused && wbState.away) {
    wbState.away = false;
    fitToGame(true);
    setPlay(true);
    showOverlay(win);
    startLoop();
  }
}

function isWhiteboardOpen() {
  return wbState.visible;
}

function scheduleSave() {
  if (wbState.saveTimer) clearTimeout(wbState.saveTimer);
  wbState.saveTimer = setTimeout(() => {
    wbState.saveTimer = null;
    shared.configStore.write(shared.config);
    overlays.broadcastConfig();
  }, SAVE_MS);
}

// A toolbar move right before quitting is still written.
function flushSave() {
  if (!wbState.saveTimer) return;
  clearTimeout(wbState.saveTimer);
  wbState.saveTimer = null;
  shared.configStore?.write(shared.config);
}

const fromBoard = (e) => !!shared.whiteboardWin && !shared.whiteboardWin.isDestroyed() && e.sender === shared.whiteboardWin.webContents;
const fromMain = (e) => !!shared.mainWin && !shared.mainWin.isDestroyed() && e.sender === shared.mainWin.webContents;

function readPng(dataUrl) {
  const buf = decodePng(dataUrl);
  if (!buf) return null;
  const img = nativeImage.createFromBuffer(buf);
  return !img.isEmpty() && pngSizeOk(img.getSize(), MAX_PNG_SIDE) ? buf : null;
}

// Pictures folder only; the page never chooses the path. Only the file name goes back (no personal folder in logs).
async function savePng(dataUrl) {
  const at = Date.now();
  if (!wbState.visible || at - wbState.pngAt < PNG_GAP_MS) return { ok: false };
  wbState.pngAt = at;
  const buf = readPng(dataUrl);
  if (!buf) return { ok: false };
  const dir = app.getPath('pictures');
  const prefix = tr('lousa', 'whiteboard');
  const now = new Date();
  await fs.promises.mkdir(dir, { recursive: true });
  for (let n = 0; n < SAME_NAME_TRIES; n++) {
    const name = pngFileName(prefix, now, n);
    try {
      await fs.promises.writeFile(path.join(dir, name), buf, { flag: 'wx' });
      dlog('lousa: imagem salva', { kb: Math.round(buf.length / 1024) });
      return { ok: true, name };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
  }
  return { ok: false };
}

function registerWhiteboardIpc() {
  app.on('before-quit', flushSave);
  ipcMain.on('whiteboard:close', (e) => {
    if (fromBoard(e)) closeWhiteboard();
  });
  ipcMain.on('whiteboard:set-mode', (e, play) => {
    if (fromBoard(e) && wbState.visible && !wbState.away) setPlay(play === true);
  });
  ipcMain.on('whiteboard:rects', (e, rects) => {
    if (!fromBoard(e)) return;
    wbState.rects = (Array.isArray(rects) ? rects : [])
      .slice(0, MAX_RECTS)
      .map((r) => ({ x: Number(r?.x) || 0, y: Number(r?.y) || 0, w: Math.max(0, Number(r?.w) || 0), h: Math.max(0, Number(r?.h) || 0) }));
  });
  ipcMain.on('whiteboard:prefs', (e, v) => {
    if (!fromBoard(e)) return;
    shared.config.whiteboard = cleanPrefs(v, shared.config.whiteboard);
    scheduleSave();
  });
  ipcMain.on('whiteboard:reset-position', (e) => {
    if (!fromMain(e)) return;
    shared.config.whiteboard = cleanPrefs({ medalAt: null, collapsed: false }, shared.config.whiteboard);
    if (wbState.saveTimer) clearTimeout(wbState.saveTimer);
    wbState.saveTimer = null;
    shared.configStore.write(shared.config);
    overlays.broadcastConfig();
  });
  ipcMain.handle('whiteboard:save-png', async (e, dataUrl) => {
    if (!fromBoard(e)) return { ok: false };
    try {
      return await savePng(dataUrl);
    } catch (err) {
      dlog('lousa: imagem não salva', { code: String(err?.code || err?.name || 'error') });
      return { ok: false };
    }
  });
}

// Another overlay opening (or a quick Esc) only switches the board to play mode: the drawing stays.
overlayExclusive.registerOverlay('whiteboard', { isOpen: isDrawing, close: () => setPlay(true) });

Object.assign(exports, { toggleWhiteboard, closeWhiteboard, isWhiteboardOpen, setWhiteboardGameFocus, registerWhiteboardIpc });
