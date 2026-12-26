'use strict';

// Alarm and note capsules grow under the mouse: the anchor is the edge that never moves (the one nearest to the screen's side).
function anchorFrom(bounds, area) {
  const right = bounds.x + bounds.width / 2 > area.x + area.width / 2;
  return { x: right ? bounds.x + bounds.width : bounds.x, y: bounds.y, right };
}

function boundsFrom(anchor, size) {
  return { x: anchor.right ? anchor.x - size.width : anchor.x, y: anchor.y, width: size.width, height: size.height };
}

const within = (v, min, max) => Math.max(min, Math.min(v, Math.max(min, max)));

function clampRect(b, area) {
  return { ...b, x: Math.round(within(b.x, area.x, area.x + area.width - b.width)), y: Math.round(within(b.y, area.y, area.y + area.height - b.height)) };
}

// A capsule that closes as the drag starts gets smaller: it moves to stay under the mouse.
function keepUnder(anchor, size, point) {
  const b = boundsFrom(anchor, size);
  const dx = point.x - within(point.x, b.x, b.x + b.width - 1);
  const dy = point.y - within(point.y, b.y, b.y + b.height - 1);
  return { ...anchor, x: anchor.x + dx, y: anchor.y + dy };
}

// Positions saved before the capsules are the top left corner of a fixed-width window.
function readAnchor(saved, oldWidth, areaOf) {
  if (!saved || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return null;
  if (typeof saved.right === 'boolean') return { x: saved.x, y: saved.y, right: saved.right };
  const old = { x: saved.x, y: saved.y, width: oldWidth, height: 1 };
  return anchorFrom(old, areaOf(old));
}

const MAX_HEIGHT = 900;

// Css px a capsule may grow to: at a big size 900 of them are taller than the screen.
const maxHeight = (area, zoom) => Math.min(MAX_HEIGHT, Math.floor(area.height / zoom));

function cleanSize(width, height) {
  const fit = (v, min, max, fallback) => Math.max(min, Math.min(max, Math.round(Number(v)) || fallback));
  return { width: fit(width, 40, 700, 160), height: fit(height, 40, MAX_HEIGHT, 58) };
}

// Css px a HUD panel still draws above its highest button.
const ABOVE_BUTTONS = 10;

// Empty css px above the HUD panel, from the buttons its page reports; null before the first ones.
function emptyAbove(rects) {
  return rects.length ? Math.max(0, Math.min(...rects.map((r) => r.y)) - ABOVE_BUTTONS) : null;
}

// Top of a window whose first `empty` px draw nothing: only what is drawn has to be on the screen.
function fitDrawn(y, height, empty, area) {
  return Math.max(area.y - empty, Math.min(y, area.y + area.height - height));
}

// The empty top may lie on the monitor above: only what is drawn says which screen the HUD is on.
const drawnPart = (b, empty) => ({ ...b, y: b.y + empty, height: Math.max(1, b.height - empty) });

module.exports = { drawnPart, anchorFrom, boundsFrom, clampRect, keepUnder, readAnchor, cleanSize, maxHeight, fitDrawn, emptyAbove };
