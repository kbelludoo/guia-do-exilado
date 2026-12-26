'use strict';
// Deflate/Inflate for PoB2's Lua: Deflate(str, true) asks for gzip (trade links), the build codes stay zlib.
const zlib = require('node:zlib');

// Same cap as the pasted build codes: a small code can grow without end when opened.
const LIMIT = { maxOutputLength: 20 * 1024 * 1024 };

const isGzip = (buf) => buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;

function deflateFor(raw, gzip = false) {
  return gzip ? zlib.gzipSync(raw) : zlib.deflateSync(raw);
}

// The trade site's own search ids are gzip; build codes are zlib; some old codes are raw deflate.
function inflateAny(raw) {
  if (isGzip(raw)) return zlib.gunzipSync(raw, LIMIT);
  try {
    return zlib.inflateSync(raw, LIMIT);
  } catch {
    return zlib.inflateRawSync(raw, LIMIT);
  }
}

module.exports = { deflateFor, inflateAny };
