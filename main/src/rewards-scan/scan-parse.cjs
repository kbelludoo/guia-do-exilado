'use strict';
// Which game panel the capture shows and where its parts are. Pure (no Electron). Sizes are fractions of the game height:
// the game scales its panels with the height and keeps them on the left side of its 16:9 area. Measured on 3840x2160 captures.
// left = where that area starts in the picture (0, or the empty band of an ultrawide screen).

// The only part of the picture that is read: from below the app's own pill to the bottom of the panels.
const PANEL = { top: 0.1, bottom: 0.76, right: 1.2 };

// Titles without spaces (the reader splits "FAVOU RS"). The Portuguese ones are a guess until checked with a Portuguese client.
const RITUAL_TITLE = /^(favou?rs|favores)$/;
const TRIBUTE = /\d(tribute|tributo)$/;
const WELL_TITLE = /^\w{0,3}(wellofsouls|po[cç]odasalmas)$/;
const REMNANT_TITLE = /runeshape|combina(tions|coes|ções)/;
// The area name in the corner also says "The Well of Souls": a panel title sits near the panels' middle line.
const TITLE_X = 0.58;
const TITLE_SPREAD = 0.2;

const GRID = { cols: 12, rows: 10, cell: 0.0488, dx: -0.2928, dy: 0.1056, x: 0.2856, y: 0.2472 };
// The item's slot in the Well, from the middle of the title.
const SLOT = { dy: 0.131, w: 0.12, h: 0.21 };
const WELL_WIDTH = 0.5;
const LIST = { left: 0.02, right: 0.52, top: 0.12, bottom: 0.66 };
// The names of that list alone, without the rune drawings and the scene around the book.
const NAMES = { left: 0.13, right: 0.51, top: 0.13, bottom: 0.68 };
const REWARD = /^\W{0,3}(\d{1,2}|[il|t!])\s?[x×]\s+\S{3}/i;
const MIN_REWARDS = 2;

const compact = (t) => String(t).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const midX = (l) => l.x + l.w / 2;
const midY = (l) => l.y + l.h / 2;

function panelRegion(imgW, imgH, left = 0) {
  const y = Math.round(PANEL.top * imgH);
  return { x: left, y, width: Math.min(imgW - left, Math.round(PANEL.right * imgH)), height: Math.min(imgH - y, Math.round((PANEL.bottom - PANEL.top) * imgH)) };
}

function namesRegion(imgW, imgH, left = 0) {
  const x = left + Math.round(NAMES.left * imgH);
  const y = Math.round(NAMES.top * imgH);
  return { x, y, width: Math.min(imgW - x, Math.round((NAMES.right - NAMES.left) * imgH)), height: Math.round((NAMES.bottom - NAMES.top) * imgH) };
}

// lines = the recognised text in pixels of the whole game picture.
function classifyScreen(lines, imgH, left = 0) {
  const list = Array.isArray(lines) ? lines : [];
  const title = (re) => list.find((l) => re.test(compact(l.t)) && Math.abs((midX(l) - left) / imgH - TITLE_X) < TITLE_SPREAD) || null;
  const ritual = title(RITUAL_TITLE);
  if (ritual || title(TRIBUTE)) return { kind: 'ritual', header: ritual, lines: [] };
  const well = title(WELL_TITLE);
  if (well) return { kind: 'well', header: well, lines: wellLines(list, well, imgH) };
  const inList = list.filter((l) => l.x - left >= LIST.left * imgH && l.x + l.w - left <= LIST.right * imgH && midY(l) >= LIST.top * imgH && midY(l) <= LIST.bottom * imgH);
  const named = list.some((l) => REMNANT_TITLE.test(compact(l.t)) && midX(l) - left < LIST.right * imgH);
  const rewards = inList.filter((l) => REWARD.test(l.t)).length;
  if (rewards >= (named ? 1 : MIN_REWARDS)) return { kind: 'remnant', header: null, lines: inList };
  return { kind: 'none', header: null, lines: [] };
}

// Text of the options only: under the title and centred on it.
function wellLines(list, title, imgH) {
  const cx = midX(title);
  return list.filter((l) => l !== title && l.y > title.y + title.h && Math.abs(midX(l) - cx) < 0.04 * imgH && l.w < WELL_WIDTH * imgH);
}

// Reward grid of the Ritual window; without a readable title, its usual place. The config can move it (experimental.json "ritualGrid").
function ritualGrid(header, imgW, imgH, custom, left = 0) {
  const cell = (custom?.cellFrac || GRID.cell) * imgH;
  const x = custom?.left ? custom.left * imgW : header ? midX(header) + GRID.dx * imgH : left + GRID.x * imgH;
  const y = custom?.top ? custom.top * imgH : header ? midY(header) + GRID.dy * imgH : GRID.y * imgH;
  return { x, y, cell, cols: GRID.cols, rows: GRID.rows };
}

function wellSlot(header, imgW, imgH) {
  const width = Math.round(SLOT.w * imgH);
  const height = Math.round(SLOT.h * imgH);
  const x = Math.round(midX(header) - width / 2);
  const y = Math.round(midY(header) + SLOT.dy * imgH - height / 2);
  return x >= 0 && y >= 0 && x + width <= imgW && y + height <= imgH ? { x, y, width, height } : null;
}

// What the overlay page gets: a step while reading (kind progress), then the result or the error.
function rewardsPayload(fields) {
  return { at: Date.now(), kind: 'error', error: '', imgW: 1, imgH: 1, lines: [], items: [], ...fields };
}

module.exports = { panelRegion, namesRegion, classifyScreen, ritualGrid, wellSlot, rewardsPayload };
