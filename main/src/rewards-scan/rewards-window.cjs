'use strict';
// Covers the game window and never takes the mouse: labels drawn where the scan found each reward. Esc or losing the game closes it.
const { BrowserWindow, screen } = require('electron');
const shared = require('../app/shared.cjs');
const { PRELOAD } = require('../app/constants.cjs');
const { menuZoom } = require('../windowing/zoom.cjs');
const { gameBounds } = require('../windowing/game-place.cjs');
const overlays = require('../windowing/overlays.cjs');
const overlayExclusive = require('../windowing/overlay-exclusive.cjs');

// The page answers in a frame or two; a stuck page must not hold the reading.
const PAINT_WAIT_MS = 250;

const state = { win: null, visible: false, booting: null, onPainted: null, turn: 0 };

function createWindow() {
  const win = new BrowserWindow({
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
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  // Own origin: Chromium zoom is per origin.
  win.loadURL(overlays.overlayUrl('rewards', 'rewards'));
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(menuZoom()));
  win.on('closed', () => {
    if (state.win === win) state.win = null;
    state.visible = false;
  });
  state.win = win;
  return win;
}

// A key pressed while the page still loads waits for the same load.
function readyWindow() {
  if (state.win && state.win.__ready && !state.win.isDestroyed()) return Promise.resolve(state.win);
  if (state.booting) return state.booting;
  const win = state.win && !state.win.isDestroyed() ? state.win : createWindow();
  state.booting = overlays
    .whenOverlayReady(win, '.rs')
    .then((ok) => (ok ? win : null))
    .finally(() => (state.booting = null));
  return state.booting;
}

function area() {
  const g = gameBounds();
  return g || screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
}

// turn = closeCount() when the reading started: closed since then, it stays closed.
async function showRewards(payload, turn = state.turn) {
  if (turn !== state.turn) return false;
  const win = await readyWindow();
  if (!win || turn !== state.turn) return false;
  overlayExclusive.closeOthers('rewards');
  win.setBounds(area());
  // Not in namedWindows (it must not count as a menu opening), so it gets the settings here.
  overlays.send(win, 'config:changed', shared.config);
  overlays.send(win, 'rscan:show', payload);
  win.showInactive();
  state.visible = true;
  return true;
}

// Loads the page off screen, so the progress pill can show at once.
async function warmRewards() {
  return !!(await readyWindow());
}

// The last thing sent to the page is on screen (the old labels are gone).
function whenPainted() {
  return new Promise((resolve) => {
    const timer = setTimeout(() => state.onPainted?.(), PAINT_WAIT_MS);
    state.onPainted = () => {
      clearTimeout(timer);
      state.onPainted = null;
      resolve();
    };
  });
}

const painted = () => state.onPainted?.();

const closeCount = () => state.turn;

function hideRewards() {
  state.turn += 1;
  if (!state.visible) return;
  state.visible = false;
  if (state.win && !state.win.isDestroyed()) state.win.hide();
}

const isRewardsOpen = () => state.visible;

overlayExclusive.registerOverlay('rewards', { isOpen: isRewardsOpen, close: hideRewards });

// The feature was turned off: frees the page (each window is a Chromium process).
function freeRewards() {
  hideRewards();
  if (state.win && !state.win.isDestroyed()) state.win.destroy();
}

module.exports = { showRewards, hideRewards, freeRewards, isRewardsOpen, closeCount, warmRewards, whenPainted, painted };
