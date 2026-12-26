// Search and exchange links for the PoE2 trade site. Since the move to pathofexile2.com (18/12/2026) the site ignores "?q=" and opens an
// empty search; it reads the search from the path instead, as base64url gzip of the query JSON. Tests: npm run test:trade.
import { TRADE_EXCHANGE_BASE, TRADE_SEARCH_BASE } from './trade-site';

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const WINDOW = 32768;
const MAX_TRIES = 64;

class BitWriter {
  private readonly bytes: number[] = [];
  private acc = 0;
  private n = 0;

  // Plain values go least significant bit first.
  put(value: number, count: number): void {
    this.acc |= value << this.n;
    this.n += count;
    while (this.n >= 8) {
      this.bytes.push(this.acc & 0xff);
      this.acc >>>= 8;
      this.n -= 8;
    }
  }

  // Huffman codes go most significant bit first.
  code(code: number, len: number): void {
    let rev = 0;
    for (let i = 0; i < len; i++) rev = (rev << 1) | ((code >>> i) & 1);
    this.put(rev, len);
  }

  finish(): number[] {
    if (this.n) this.bytes.push(this.acc & 0xff);
    return this.bytes;
  }
}

// Fixed Huffman table of RFC 1951 (3.2.6).
function symbol(w: BitWriter, s: number): void {
  if (s < 144) w.code(0x30 + s, 8);
  else if (s < 256) w.code(0x190 + s - 144, 9);
  else if (s < 280) w.code(s - 256, 7);
  else w.code(0xc0 + s - 280, 8);
}

function lastIndexAtMost(table: readonly number[], v: number): number {
  let i = table.length - 1;
  while (table[i] > v) i--;
  return i;
}

function backReference(w: BitWriter, len: number, dist: number): void {
  const l = lastIndexAtMost(LEN_BASE, len);
  symbol(w, 257 + l);
  w.put(len - LEN_BASE[l], LEN_EXTRA[l]);
  const d = lastIndexAtMost(DIST_BASE, dist);
  w.code(d, 5);
  w.put(dist - DIST_BASE[d], DIST_EXTRA[d]);
}

// One fixed-Huffman block with greedy LZ77. Real compression on purpose: the site does not open "stored" gzip past ~255 bytes.
function deflate(data: Uint8Array): number[] {
  const w = new BitWriter();
  w.put(1, 1);
  w.put(1, 2);
  const head = new Map<number, number>();
  const prev = new Int32Array(data.length).fill(-1);
  const key = (i: number) => (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
  const insert = (i: number) => {
    if (i + MIN_MATCH > data.length) return;
    const k = key(i);
    prev[i] = head.get(k) ?? -1;
    head.set(k, i);
  };
  const longest = (i: number): { len: number; dist: number } => {
    const best = { len: 0, dist: 0 };
    if (i + MIN_MATCH > data.length) return best;
    const max = Math.min(MAX_MATCH, data.length - i);
    let cand = head.get(key(i)) ?? -1;
    for (let tries = 0; cand >= 0 && i - cand <= WINDOW && tries < MAX_TRIES && best.len < max; tries++, cand = prev[cand]) {
      let len = 0;
      while (len < max && data[cand + len] === data[i + len]) len++;
      if (len > best.len) Object.assign(best, { len, dist: i - cand });
    }
    return best;
  };
  let i = 0;
  while (i < data.length) {
    const m = longest(i);
    const step = m.len >= MIN_MATCH ? m.len : 1;
    if (step > 1) backReference(w, m.len, m.dist);
    else symbol(w, data[i]);
    for (let j = 0; j < step; j++) insert(i + j);
    i += step;
  }
  symbol(w, 256);
  return w.finish();
}

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const le32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];

function gzip(data: Uint8Array): Uint8Array {
  return Uint8Array.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff, ...deflate(data), ...le32(crc32(data)), ...le32(data.length >>> 0)]);
}

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const pathUrl = (base: string, league: string, query: unknown): string =>
  `${base}${encodeURIComponent(league.trim() || 'Standard')}/${base64Url(gzip(new TextEncoder().encode(JSON.stringify(query ?? {}))))}`;

// `body` is the search ({ query, sort }) or its query; the path holds only the query: the site sorts by price on its own.
export function tradeSearchUrl(league: string, body: unknown): string {
  return pathUrl(TRADE_SEARCH_BASE, league, body && typeof body === 'object' && 'query' in body ? body.query : body);
}

// Bulk exchange page: the same encoding of the exchange query ({ status, have, want, minimum }).
export function tradeExchangeUrl(league: string, query: unknown): string {
  return pathUrl(TRADE_EXCHANGE_BASE, league, query);
}
