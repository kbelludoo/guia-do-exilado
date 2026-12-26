'use strict';
// Fractions of the game window's inside (fx/fy 0..1), so it lands next to the game's panels at any resolution.
const { screen } = require('electron');
const { gameClientRect } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { uiRect, uiRectIn, ultrawideMode } = require('./ultrawide.cjs');

// e.g. 'top-right' puts the overlay's top right corner at (fx, fy).
const ANCHORS = {
  'top-left': [0, 0],
  top: [0.5, 0],
  'top-right': [1, 0],
  left: [0, 0.5],
  center: [0.5, 0.5],
  right: [1, 0.5],
  'bottom-left': [0, 1],
  bottom: [0.5, 1],
  'bottom-right': [1, 1],
};

function placementRect(game, size, opts, area) {
  const [ax, ay] = ANCHORS[opts.anchor] || ANCHORS['top-left'];
  const fx = Number.isFinite(opts.fx) ? opts.fx : 0;
  const fy = Number.isFinite(opts.fy) ? opts.fy : 0;
  const width = Math.round(size.width);
  // Taller than the screen: the overlay scrolls inside instead of running off the bottom.
  const height = Math.min(Math.round(size.height), area.height);
  const x0 = game.x + game.width * fx - width * ax;
  const y0 = game.y + game.height * fy - height * ay;
  const x = Math.round(Math.max(area.x, Math.min(x0, area.x + area.width - width)));
  const y = Math.round(Math.max(area.y, Math.min(y0, area.y + area.height - height)));
  return { x, y, width, height };
}

// In DIP, or null without the game window.
function gameBounds() {
  const px = gameClientRect();
  if (!px) return null;
  try {
    return screen.screenToDipRect(null, px);
  } catch {
    return px;
  }
}

// Where the game draws its panels: the centred 16:9 area on an ultrawide screen (Settings > Overlays).
function uiArea(rect) {
  return uiRect(rect, ultrawideMode(shared.config));
}

// The same 16:9 area inside the display's work area (no taskbar).
function uiWorkArea(display) {
  return uiRectIn(display.bounds, display.workArea, ultrawideMode(shared.config));
}

// The game's side panel (inventory, stash) is this wide for its height.
const PANEL_RATIO = 986 / 1600;

// Where a card of width `w` goes to sit beside the panel under `point`. In windowed mode the panels follow the game's
// window, not the screen's edge.
function besidePanel(point, screenRect, w) {
  const game = gameBounds();
  const onGame = game && point.x >= game.x && point.x < game.x + game.width && point.y >= game.y && point.y < game.y + game.height;
  const ui = uiArea(onGame ? game : screenRect);
  const panel = Math.round(ui.height * PANEL_RATIO);
  return { x: point.x - ui.x > ui.width / 2 ? ui.x + ui.width - panel - w : ui.x + panel, y: ui.y };
}

// Returns true when the game window was found (false = placed on the screen under the mouse).
function placeOnGame(win, opts = {}) {
  if (!win || win.isDestroyed()) return false;
  const cur = win.getBounds();
  const size = { width: opts.width ?? cur.width, height: opts.height ?? cur.height };
  const game = gameBounds();
  const display = game ? screen.getDisplayMatching(game) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const ref = uiArea(game || display.bounds);
  win.setBounds(placementRect(ref, size, opts, display.bounds));
  return !!game;
}

Object.assign(exports, { placeOnGame, gameBounds, besidePanel, uiArea, uiWorkArea });
