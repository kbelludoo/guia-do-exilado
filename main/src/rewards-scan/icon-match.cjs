'use strict';
// Names the item in each cell of the Ritual grid by comparing it with the app's own poe.ninja icons. Pure: raw BGRA buffers in, hits out.

// Side in pixels after shrinking one cell or icon.
const N = 12;
// Icon pixels more transparent than this show the cell behind them and are left out.
const MIN_ALPHA = 0.55;
const MIN_PIXELS = 30;
// Real captures: right items score 0.87 or more, the best wrong guess 0.71.
const MIN_SCORE = 0.8;
const FIRST_LOOK = 0.6;
// Two names this close share the same art (Orb of Transmutation and its Greater and Perfect kinds).
const TIE = 0.03;
// Set-aside rewards that cannot be paid for yet are drawn without colour: they are compared in grey, where look-alike icons get closer.
// Mean colour spread (0-255) of such a cell is 12 at most; the blue behind any other item gives 21 or more.
const GREY_SPREAD = 16;
const GREY_TIE = 0.06;
// The title's position can be a few pixels off.
const NUDGES = [-0.03, 0, 0.03];

// The stack number and the gold seal cover these corners.
const covered = (x, y) => (y < 4 && x < 3) || (y > 7 && x > 6);

// Mean colour (and opacity) of each block of an area.
function shrink(bgra, stride, x0, y0, w, h, useAlpha) {
  const out = new Float32Array(N * N * 4);
  const count = new Float32Array(N * N);
  for (let y = 0; y < h; y++) {
    const row = ((y * N) / h) | 0;
    for (let x = 0; x < w; x++) {
      const i = ((y0 + y) * stride + x0 + x) * 4;
      const k = row * N + (((x * N) / w) | 0);
      const a = useAlpha ? bgra[i + 3] / 255 : 1;
      out[k * 4] += bgra[i] * a;
      out[k * 4 + 1] += bgra[i + 1] * a;
      out[k * 4 + 2] += bgra[i + 2] * a;
      out[k * 4 + 3] += a;
      count[k]++;
    }
  }
  for (let k = 0; k < N * N; k++) {
    const a = out[k * 4 + 3];
    for (let c = 0; c < 3; c++) out[k * 4 + c] = a ? out[k * 4 + c] / a : 0;
    out[k * 4 + 3] = count[k] ? a / count[k] : 0;
  }
  return out;
}

// How far a shrunk picture is from grey.
function colourSpread(px) {
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]);
  return sum / (N * N);
}

function toGrey(px) {
  const out = px.slice();
  for (let i = 0; i < px.length; i += 4) out[i] = out[i + 1] = out[i + 2] = 0.114 * px[i] + 0.587 * px[i + 1] + 0.299 * px[i + 2];
  return out;
}

// Only the opaque, never covered pixels, with mean 0 and length 1; null for an icon too faint to compare.
function iconFeature(bgra, w, h) {
  const px = shrink(bgra, w, 0, 0, w, h, true);
  const at = [];
  for (let k = 0; k < N * N; k++) if (px[k * 4 + 3] >= MIN_ALPHA && !covered(k % N, (k / N) | 0)) at.push(k * 4, k * 4 + 1, k * 4 + 2);
  if (at.length < MIN_PIXELS * 3) return null;
  const colour = normalized(px, at);
  return colour ? { ...colour, grey: normalized(toGrey(px), at) } : null;
}

function normalized(px, at) {
  const mean = at.reduce((s, i) => s + px[i], 0) / at.length;
  const val = Float32Array.from(at, (i) => px[i] - mean);
  const len = Math.sqrt(val.reduce((s, v) => s + v * v, 0));
  return len > 0 ? { at: Uint16Array.from(at), val: val.map((v) => v / len) } : null;
}

// Correlation from -1 to 1. val has mean 0, so the cell's own mean only matters for its length.
function similarity(cell, icon) {
  let sum = 0;
  let sq = 0;
  let dot = 0;
  for (let i = 0; i < icon.at.length; i++) {
    const v = cell[icon.at[i]];
    sum += v;
    sq += v * v;
    dot += v * icon.val[i];
  }
  const spread = sq - (sum * sum) / icon.at.length;
  return spread > 1e-6 ? dot / Math.sqrt(spread) : -1;
}

// greys = the same templates in grey.
function matchCell(viewAt, colours, greys) {
  // Most cells are empty: the straight view alone rules them out.
  const straight = viewAt(0, 0);
  if (!straight) return null;
  const grey = colourSpread(straight) < GREY_SPREAD;
  const templates = grey ? greys : colours;
  const look = grey ? toGrey : (v) => v;
  if (!templates.some((t) => similarity(look(straight), t) >= FIRST_LOOK)) return null;
  const views = NUDGES.flatMap((ny) => NUDGES.map((nx) => viewAt(nx, ny))).filter(Boolean).map(look);
  let best = null;
  let second = -1;
  for (const t of templates) {
    let score = -1;
    for (const v of views) score = Math.max(score, similarity(v, t));
    if (!best || score > best.score) {
      if (best) second = Math.max(second, best.score);
      best = { t, score };
    } else second = Math.max(second, score);
  }
  return best && best.score >= MIN_SCORE && best.score - second >= (grey ? GREY_TIE : TIE) ? best : null;
}

// grid = { x, y, cell, cols, rows } in pixels of the image. Hits: { name, cat, score, x, y, size }.
function findInGrid(bgra, imgW, imgH, grid, templates) {
  const size = Math.round(grid.cell);
  const hits = [];
  if (!(size >= N) || !templates.length) return hits;
  const greys = templates.filter((t) => t.grey).map((t) => ({ name: t.name, cat: t.cat, ...t.grey }));
  for (let r = 0; r < grid.rows; r++)
    for (let c = 0; c < grid.cols; c++) {
      const x = Math.round(grid.x + c * grid.cell);
      const y = Math.round(grid.y + r * grid.cell);
      const viewAt = (nx, ny) => {
        const vx = x + Math.round(nx * size);
        const vy = y + Math.round(ny * size);
        return vx >= 0 && vy >= 0 && vx + size <= imgW && vy + size <= imgH ? shrink(bgra, imgW, vx, vy, size, size, false) : null;
      };
      const m = matchCell(viewAt, templates, greys);
      if (m) hits.push({ name: m.t.name, cat: m.t.cat, score: Math.round(m.score * 1000) / 1000, x, y, size });
    }
  return hits;
}

module.exports = { findInGrid, iconFeature };
