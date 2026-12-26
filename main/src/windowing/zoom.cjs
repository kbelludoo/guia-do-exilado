'use strict';
const { screen } = require('electron');
const shared = require('../app/shared.cjs');

// Scales with screen height (1080p = 100%). 0.576 × 1.1 × 1.1: the old 110% became 100% twice (config v16 and v18 keep adjusted sizes).
const BASE_SCALE = 0.69696;

function overlayZoom() {
  const { bounds } = screen.getPrimaryDisplay();
  const user = Number(shared.config?.hud?.scale) || 1;
  return Math.max(0.4, Math.min(3, (bounds.height / 1080) * BASE_SCALE * user));
}

// Taller than the panel usually is: a step with two quest item bonuses plus an alarm needs ~400.
const BASE_HUD = { width: 440, height: 430 };
// ~0.7 x screen height; was 1480 until 0.8.3.
// Taller than the bar usually is (it sticks to the bottom): wrapped rewards, optionals and three alarms need up to ~280.
const BASE_HUD_BAR = { width: 850, height: 285 };
const OLD_BAR_WIDTH = 1480;

const SIZE_MIN = 0.6;
const SIZE_MAX = 2.0;

function overlaySize(kind) {
  const v = Number(shared.config?.hud?.sizes?.[kind]);
  return Number.isFinite(v) && v > 0 ? Math.max(SIZE_MIN, Math.min(SIZE_MAX, v)) : 1;
}

// Same scale as the price check: these pages are designed in its px, and 100% keeps the text size it had.
const PRICE_SCALE_KINDS = new Set(['hud', 'alarm', 'note', 'gems', 'follow', 'notice', 'castles', 'treq', 'live', 'layouts', 'runes', 'stash', 'compare']);
const PRICE_FONT_BOOST = 1.3;

function kindZoom(kind) {
  return overlayZoom() * overlaySize(kind) * (PRICE_SCALE_KINDS.has(kind) ? PRICE_FONT_BOOST : 1);
}

// Width the saved position was taken with (positions saved before posW used the old bar).
function savedHudWidth(hud) {
  if (hud?.posW) return hud.posW;
  const width = hud?.layout === 'bar' ? OLD_BAR_WIDTH : BASE_HUD.width;
  return Math.round((width * kindZoom('hud')) / PRICE_FONT_BOOST);
}

function hudSize() {
  const z = kindZoom('hud');
  const base = shared.config?.hud?.layout === 'bar' ? BASE_HUD_BAR : BASE_HUD;
  return { width: Math.round(base.width * z), height: Math.round(base.height * z) };
}

// The item card uses the price check's scale and width, so both overlays read the same.
function itemZoom() {
  return priceZoom();
}

function itemWidth() {
  return priceWidth();
}

function menuZoom() {
  return overlayZoom() * PRICE_FONT_BOOST;
}

// Macro and regex menus.
function menuWidth() {
  return Math.round(306 * menuZoom());
}

function priceZoom() {
  return kindZoom('price') * PRICE_FONT_BOOST;
}

// Page width in design px; wider than before so mod lines fit.
const PRICE_PAGE_WIDTH = 460;

function priceWidth() {
  return Math.round(PRICE_PAGE_WIDTH * priceZoom());
}

function compareZoom() {
  return kindZoom('compare');
}

// The price check's width plus the room around the panel.
const COMPARE_PAGE_WIDTH = PRICE_PAGE_WIDTH + 8;

function compareWidth() {
  return Math.round(COMPARE_PAGE_WIDTH * compareZoom());
}

function appZoom() {
  return Math.max(0.8, Math.min(1.6, Number(shared.config?.ui?.appScale) || 1));
}

function zoomOf(win) {
  if (win === shared.itemWin) return itemZoom();
  if (win === shared.compareWin) return compareZoom();
  if (win === shared.priceWin || win === shared.priceTipWin) return priceZoom();
  if (win === shared.regexWin || win === shared.macroWin) return menuZoom();
  if (win === shared.hudWin) return kindZoom('hud');
  if (win === shared.layoutWin) return kindZoom('layouts');
  // --- slot: gems ---
  if (win === shared.gemsWin) return kindZoom('gems');
  // --- slot: tree ---
  if (win === shared.treeWin) return kindZoom('tree');
  // --- slot: stash ---
  if (win === shared.stashWin) return kindZoom('stash');
  // --- slot: runes ---
  if (win === shared.runesWin) return kindZoom('runes');
  // --- slot: follow ---
  if (win === shared.followWin) return kindZoom('follow');
  if (win === shared.noticeWin) return kindZoom('notice');
  // --- slot: live ---
  if (win === shared.liveWin) return kindZoom('live');
  // --- slot: castles ---
  if (win === shared.castlesWin) return kindZoom('castles');
  // --- slot: treq ---
  if (win === shared.treqWin) return kindZoom('treq');
  if (win === shared.widgetWins?.alarm) return kindZoom('alarm');
  if (win === shared.widgetWins?.note) return kindZoom('note');
  return overlayZoom();
}

function applyZoom(win) {
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(zoomOf(win));
}

Object.assign(exports, { appZoom, hudSize, savedHudWidth, applyZoom, overlayZoom, kindZoom, itemWidth, priceWidth, priceZoom, compareZoom, compareWidth, menuZoom, menuWidth, itemZoom });
