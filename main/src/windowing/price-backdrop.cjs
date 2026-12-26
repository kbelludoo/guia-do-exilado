'use strict';
// Darkens the game behind the price check. Locked check: it takes the click, so a click on the game closes the check
// (priceTick polls the mouse) without reaching the game. Hold check: clicks pass through.
const { BrowserWindow, screen } = require('electron');
const { gameBounds } = require('./game-place.cjs');
const { disableWindowTransitions } = require('../app/win32.cjs');

// Painted by a page: a bare window color is not sure to show, and fully clear pixels would let the click through.
const BACKDROP_PAGE = 'data:text/html,' + encodeURIComponent('<!doctype html><body style="margin:0;background:rgba(0,0,0,0.35)"></body>');
let win = null;
let catching = false;

function ensureBackdrop() {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  disableWindowTransitions(win.getNativeWindowHandle());
  win.loadURL(BACKDROP_PAGE);
  win.on('closed', () => (win = null));
  return win;
}

// Covers the game window, or the screen under `anchor` when the game window is not found.
function showBackdrop(anchor, catchClicks) {
  const w = ensureBackdrop();
  const area = gameBounds() || screen.getDisplayNearestPoint(anchor).bounds;
  catching = !!catchClicks;
  w.setIgnoreMouseEvents(!catching);
  w.setBounds(area);
  w.showInactive();
  // Again once shown: on a monitor with another scale the first bounds can land wrong.
  w.setBounds(area);
}

function hideBackdrop() {
  if (win && !win.isDestroyed() && win.isVisible()) win.hide();
}

// Out of the game for a while: one process less until the next check prepares it again.
function destroyBackdrop() {
  if (win && !win.isDestroyed()) win.destroy();
}

function backdropCatchesClicks() {
  return catching && !!win && !win.isDestroyed() && win.isVisible();
}

Object.assign(exports, { prepareBackdrop: ensureBackdrop, showBackdrop, hideBackdrop, destroyBackdrop, backdropCatchesClicks });
