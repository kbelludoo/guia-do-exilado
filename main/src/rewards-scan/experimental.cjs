'use strict';
// Calibration of the Ritual scan (experimental.json in the data folder). The reading itself is switched on in the settings.
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'experimental.json';
const MAX_BYTES = 4096;
const GRID_KEYS = ['cellFrac', 'top', 'left', 'width', 'height'];

// Read once at start-up: no file watcher, a change needs an app restart.
function readExperimental(dir, fsApi = fs) {
  const off = { saveCaptures: false, ritualGrid: null };
  try {
    const file = path.join(String(dir || ''), FILE);
    const st = fsApi.statSync(file);
    if (!st.isFile() || st.size > MAX_BYTES) return off;
    const raw = JSON.parse(String(fsApi.readFileSync(file, 'utf8')).replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return off;
    return { saveCaptures: raw.saveCaptures === true, ritualGrid: cleanGrid(raw.ritualGrid) };
  } catch {
    return off;
  }
}

// Fractions of the game height (cellFrac) or of the game window (top/left/width/height), for calibrating the Ritual scan.
function cleanGrid(g) {
  if (!g || typeof g !== 'object') return null;
  const out = {};
  for (const k of GRID_KEYS) {
    const v = Number(g[k]);
    if (Number.isFinite(v) && v > 0 && v <= 1) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

let cache = null;

function experimental() {
  if (!cache) {
    const { app } = require('electron');
    cache = readExperimental(app.getPath('userData'));
  }
  return cache;
}

// Off unless the player turned it on: a missing or damaged value never reads the screen.
const isRewardsScanOn = (config) => config?.rewardsScan?.enabled === true;

module.exports = { readExperimental, experimental, isRewardsScanOn };
