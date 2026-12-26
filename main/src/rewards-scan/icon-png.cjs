'use strict';
// Decodes the app's own icon PNGs (8-bit RGBA, not interlaced) without Electron, so the icon worker can do it.
const zlib = require('node:zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SIDE = 1024;
const BPP = 4;

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function unfilter(raw, w, h) {
  const stride = w * BPP;
  const out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const type = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= BPP ? out[row + x - BPP] : 0;
      const b = y ? out[row - stride + x] : 0;
      const c = x >= BPP && y ? out[row - stride + x - BPP] : 0;
      const v = raw[src + x];
      if (type === 0) out[row + x] = v;
      else if (type === 1) out[row + x] = v + a;
      else if (type === 2) out[row + x] = v + b;
      else if (type === 3) out[row + x] = v + ((a + b) >> 1);
      else if (type === 4) out[row + x] = v + paeth(a, b, c);
      else return null;
    }
  }
  return out;
}

// PNG bytes → { bgra, w, h } with straight (not premultiplied) alpha; null for any other kind of PNG.
function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE)) return null;
  let w = 0;
  let h = 0;
  const idat = [];
  for (let p = 8; p + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (data.length !== len) return null;
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      // Bit depth 8, colour type 6 (RGBA), no interlace.
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) return null;
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !h || w > MAX_SIDE || h > MAX_SIDE || !idat.length) return null;
  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  if (raw.length < (w * BPP + 1) * h) return null;
  const rgba = unfilter(raw, w, h);
  if (!rgba) return null;
  for (let i = 0; i < rgba.length; i += BPP) {
    const r = rgba[i];
    rgba[i] = rgba[i + 2];
    rgba[i + 2] = r;
  }
  return { bgra: rgba, w, h };
}

module.exports = { decodePng };
