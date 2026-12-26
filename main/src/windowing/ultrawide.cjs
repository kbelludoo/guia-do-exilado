'use strict';
// On a screen wider than 16:9 the game draws its panels inside the centred 16:9 area.
const RATIO = 16 / 9;
// "Automatic" waits for a clearly wider window, so 16:9 with a few pixels of border stays as it is.
const AUTO_MIN = RATIO * 1.05;
const MODES = ['auto', 'always', 'never'];

function ultrawideMode(cfg) {
  const m = cfg?.display?.ultrawide;
  return MODES.includes(m) ? m : 'auto';
}

function ultrawideActive(rect, mode) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0) || mode === 'never') return false;
  const r = rect.width / rect.height;
  return mode === 'always' ? r > RATIO : r >= AUTO_MIN;
}

// The rect itself when the mode is off or the window is not wider than 16:9.
function uiRect(rect, mode) {
  if (!ultrawideActive(rect, mode)) return rect;
  const width = Math.round(rect.height * RATIO);
  return { x: rect.x + Math.round((rect.width - width) / 2), y: rect.y, width, height: rect.height };
}

// Decided by the whole screen (a side taskbar must not make 16:9 look wide), then cut out of the usable area.
function uiRectIn(bounds, area, mode) {
  const ui = uiRect(bounds, mode);
  if (!area || ui === bounds) return area;
  const x = Math.max(area.x, ui.x);
  const right = Math.min(area.x + area.width, ui.x + ui.width);
  return { x, y: area.y, width: Math.max(0, right - x), height: area.height };
}

// Width of the empty band at each side, in the same units as width/height.
function sideBand(width, height, mode) {
  return uiRect({ x: 0, y: 0, width, height }, mode).x;
}

module.exports = { ultrawideMode, uiRect, uiRectIn, sideBand };
