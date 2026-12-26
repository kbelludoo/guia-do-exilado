'use strict';
// Whiteboard settings and the saved picture: plain checks, no Electron (scripts/test-whiteboard.mjs).

const COLORS = ['#ff9b4a', '#ec6a5a', '#7fd18b', '#9cc0f0', '#f1ebe0'];
const WIDTH_MIN = 2;
const WIDTH_MAX = 14;
const PNG_PREFIX = 'data:image/png;base64,';
// A full 4K drawing is far below this.
const MAX_PNG_BYTES = 25 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const frac = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null;
};

// Only the fields the toolbar saves; anything else is dropped (like `bar`, the place up to 0.12.2, measured another way).
function cleanPrefs(v, cur) {
  const out = isObj(cur) ? { ...cur } : { enabled: true };
  if (!isObj(v)) return out;
  if (typeof v.color === 'string' && COLORS.includes(v.color.toLowerCase())) out.color = v.color.toLowerCase();
  if (v.width !== undefined) {
    const n = Math.round(Number(v.width));
    if (Number.isFinite(n)) out.width = Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, n));
  }
  if (v.medalAt === null) out.medalAt = null;
  else if (isObj(v.medalAt)) {
    const x = frac(v.medalAt.x);
    const y = frac(v.medalAt.y);
    if (x !== null && y !== null) out.medalAt = { x, y };
  }
  if (v.collapsed !== undefined) out.collapsed = v.collapsed === true;
  return out;
}

// config.json and the Settings page: enabled is a plain boolean; the toolbar fields go through cleanPrefs.
function cleanWhiteboard(v) {
  if (!isObj(v)) return { enabled: true };
  const base = { enabled: v.enabled !== false, medalAt: null };
  return cleanPrefs({ color: v.color, width: v.width, medalAt: v.medalAt ?? null, collapsed: v.collapsed }, base);
}

// The toolbar fields belong to the main process: an older copy saved by another window must not undo them.
function keepToolbarFields(next, prev) {
  if (!isObj(next)) return next;
  const p = isObj(prev) ? prev : {};
  const out = { ...next, medalAt: isObj(p.medalAt) ? p.medalAt : null, collapsed: p.collapsed === true };
  if (p.color !== undefined) out.color = p.color;
  else delete out.color;
  if (p.width !== undefined) out.width = p.width;
  else delete out.width;
  return out;
}

// Returns the picture bytes, or null when it is not a real PNG of a sane size.
function decodePng(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(PNG_PREFIX)) return null;
  const b64 = dataUrl.slice(PNG_PREFIX.length);
  if (b64.length > Math.ceil((MAX_PNG_BYTES * 4) / 3) + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < PNG_SIGNATURE.length || !buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return null;
  return buf;
}

// size comes from the decoded picture; an empty or huge one did not come from the board.
function pngSizeOk(size, maxSide) {
  const w = Number(size?.width);
  const h = Number(size?.height);
  return Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= maxSide && h <= maxSide;
}

const pad = (n) => String(n).padStart(2, '0');

// prefix comes from the app language; n > 0 only when a file with the same second already exists.
function pngFileName(prefix, date, n = 0) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const name = /^[a-z]{1,20}$/i.test(String(prefix)) ? prefix : 'whiteboard';
  return `${name}_${stamp}${n > 0 ? `_${n}` : ''}.png`;
}

module.exports = { cleanPrefs, cleanWhiteboard, keepToolbarFields, decodePng, pngSizeOk, pngFileName };
