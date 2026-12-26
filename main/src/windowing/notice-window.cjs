'use strict';
// Short in-game notice at the top of the game: the mouse goes through it, it never takes focus and it hides by itself.
// Only shown while PoE2 is in front; otherwise the notice is dropped.
const { BrowserWindow, ipcMain } = require('electron');
const { foregroundInfo } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { applyZoom, kindZoom } = require('./zoom.cjs');
const { placeOnGame } = require('./game-place.cjs');
const overlays = require('./overlays.cjs');
const { cleanFollowNotice } = require('../follow/follow-payloads.cjs');

const SHOW_MS = 8000;
// The page reports its size right after drawing; this is only for when that never comes.
const SIZE_WAIT_MS = 600;
const PLACE_FY = 0.03;
const MIN_SIZE = 60;
const MAX_SIZE = 1200;

const noticeState = { shown: false, pending: false, width: 672, height: 200, hideTimer: null, sizeTimer: null };

function createNoticeWindow() {
  shared.noticeWin = new BrowserWindow({
    width: noticeState.width,
    height: noticeState.height,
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
  shared.noticeWin.setAlwaysOnTop(true, 'screen-saver');
  shared.noticeWin.setIgnoreMouseEvents(true);
  // Own origin: Chromium zoom is per origin.
  shared.noticeWin.loadURL(overlays.overlayUrl('notice', 'notice'));
  shared.noticeWin.webContents.on('did-finish-load', () => applyZoom(shared.noticeWin));
  shared.noticeWin.on('closed', () => {
    shared.noticeWin = null;
    clearTimers();
    noticeState.shown = false;
    noticeState.pending = false;
  });
}

function clearTimers() {
  clearTimeout(noticeState.hideTimer);
  clearTimeout(noticeState.sizeTimer);
  noticeState.hideTimer = null;
  noticeState.sizeTimer = null;
}

function placeNotice() {
  const z = kindZoom('notice');
  placeOnGame(shared.noticeWin, { fx: 0.5, fy: PLACE_FY, anchor: 'top', width: Math.round(noticeState.width * z), height: Math.round(noticeState.height * z) });
}

function showNow() {
  const win = shared.noticeWin;
  if (!noticeState.pending || !win || win.isDestroyed()) return;
  noticeState.pending = false;
  clearTimeout(noticeState.sizeTimer);
  // Checked again: the game may have lost focus while the window loaded.
  if (!foregroundInfo().poeFocused) return dlog('aviso: descartado', { motivo: 'jogo sem foco' });
  placeNotice();
  win.showInactive();
  win.moveTop();
  noticeState.shown = true;
  clearTimeout(noticeState.hideTimer);
  noticeState.hideTimer = setTimeout(hideNotice, SHOW_MS);
}

function hideNotice() {
  clearTimers();
  noticeState.pending = false;
  if (!noticeState.shown) return;
  noticeState.shown = false;
  if (shared.noticeWin && !shared.noticeWin.isDestroyed()) shared.noticeWin.hide();
}

function isNoticeShown() {
  return noticeState.shown || noticeState.pending;
}

// deliver(win) sends the content to the #/notice page; other features can reuse the window with their own channel.
async function showNotice(deliver) {
  if (!foregroundInfo().poeFocused) return dlog('aviso: descartado', { motivo: 'jogo sem foco' });
  if (!shared.noticeWin) createNoticeWindow();
  const ok = await overlays.whenOverlayReady(shared.noticeWin, '.nt-root');
  if (!ok || !shared.noticeWin) return dlog('aviso: janela não abriu');
  // Not in namedWindows (it must not count as a menu opening), so it gets the settings here.
  overlays.send(shared.noticeWin, 'config:changed', shared.config);
  applyZoom(shared.noticeWin);
  noticeState.pending = true;
  deliver(shared.noticeWin);
  clearTimeout(noticeState.sizeTimer);
  noticeState.sizeTimer = setTimeout(showNow, SIZE_WAIT_MS);
}

function registerNoticeIpc() {
  ipcMain.on('follow:notify', (e, notice) => {
    if (!shared.mainWin || shared.mainWin.isDestroyed() || e.sender !== shared.mainWin.webContents) return;
    const cfg = shared.config?.follow;
    if (cfg?.enabled === false || cfg?.notify === false) return;
    const clean = cleanFollowNotice(notice);
    if (!clean) return dlog('aviso: recusado');
    dlog('aviso de etapa: pedido', { nivel: clean.level, deNivel: clean.fromLevel });
    showNotice((win) => overlays.send(win, 'follow:notice', clean)).catch((err) => dlog('aviso: erro', { msg: err.message }));
  });
  ipcMain.on('follow:notice-size', (e, width, height) => {
    if (!shared.noticeWin || shared.noticeWin.isDestroyed() || e.sender !== shared.noticeWin.webContents) return;
    noticeState.width = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number(width) || noticeState.width)));
    noticeState.height = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(Number(height) || noticeState.height)));
    if (!shared.noticeWin || shared.noticeWin.isDestroyed()) return;
    if (noticeState.pending) showNow();
    else if (noticeState.shown) placeNotice();
  });
}

Object.assign(exports, { hideNotice, isNoticeShown, registerNoticeIpc });
