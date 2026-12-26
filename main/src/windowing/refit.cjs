'use strict';
const { screen } = require('electron');
const { dlog } = require('../app/debug-log.cjs');
const { applyZoom } = require('./zoom.cjs');
const hudWindow = require('./hud-window.cjs');
const overlays = require('./overlays.cjs');
const widgets = require('./widgets.cjs');
const layoutWindow = require('./layout-window.cjs');

// --- slot: gems ---
const gemsWindow = require('./gems-window.cjs');

// --- slot: tree ---
const treeWindow = require('./tree-window.cjs');

// --- slot: stash ---
const stashWindow = require('./stash-window.cjs');

// --- slot: runes ---
const runesWindow = require('./runes-window.cjs');

// --- slot: follow ---
const followWindow = require('./follow-window.cjs');

// --- slot: live ---
const liveWindow = require('./live-window.cjs');

// --- slot: castles ---
const castlesWindow = require('./castles-window.cjs');

// --- slot: treq ---
const requestsWindow = require('./requests-window.cjs');

// Every overlay but the HUD's place: the scale setting and a new screen each move the HUD in their own way.
function refitOverlays() {
  for (const w of overlays.overlayWindows()) applyZoom(w);
  widgets.resizeWidgets();
  layoutWindow.resizeLayoutWindow();
  // --- slot: gems ---
  gemsWindow.resizeGemsWindow();

  // --- slot: tree ---
  treeWindow.resizeTreeWindow();

  // --- slot: stash ---
  stashWindow.resizeStashWindow();

  // --- slot: runes ---
  runesWindow.resizeRunesWindow();

  // --- slot: follow ---
  followWindow.resizeFollowWindow();

  // --- slot: live ---
  liveWindow.resizeLiveWindow();

  // --- slot: castles ---
  castlesWindow.resizeCastlesWindow();

  // --- slot: treq ---
  requestsWindow.resizeRequestsWindow();
}

// Windows sends several of these in a row while it changes the resolution or docks a laptop.
const SETTLE_MS = 500;
let settleTimer = null;

function screenChanged(reason) {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    dlog('tela mudou, janelas ajustadas', { motivo: reason });
    refitOverlays();
    hudWindow.refitHud();
  }, SETTLE_MS);
}

function watchScreens() {
  // The work area alone changes whenever the taskbar hides.
  screen.on('display-metrics-changed', (_e, _display, changed) => {
    if (changed.includes('bounds') || changed.includes('scaleFactor')) screenChanged('resolução');
  });
  screen.on('display-added', () => screenChanged('monitor ligado'));
  screen.on('display-removed', () => screenChanged('monitor desligado'));
}

module.exports = { refitOverlays, watchScreens };
