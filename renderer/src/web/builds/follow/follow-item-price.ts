// Pure helpers for parsing, relaxing and formatting minimum Trade2 prices on followed build items.

export interface ParsedTradeUrl {
  league: string;
  query: Record<string, unknown>;
  region: string;
}

const CURRENCY_SHORT: Readonly<Record<string, string>> = {
  exalted: 'ex',
  divine: 'div',
  chaos: 'c',
  alch: 'alch',
  alchemy: 'alch',
  regal: 'reg',
  vaal: 'vaal',
  chance: 'ch',
  annul: 'annul',
  mirror: 'mir',
  transmute: 'tr',
  aug: 'aug',
  augmentation: 'aug',
};

const RE_TRADE_URL = /^https:\/\/pathofexile2\.com(\/br)?\/trade\/search\/poe2\/([^/?#]+)\?q=([^#]+)$/;

export function parseFollowTradeUrl(url: string): ParsedTradeUrl | null {
  const m = RE_TRADE_URL.exec(String(url || '').trim());
  if (!m) return null;
  try {
    const region = m[1] ?? '';
    const league = decodeURIComponent(m[2]);
    const parsed: unknown = JSON.parse(decodeURIComponent(m[3]));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return { region, league, query: parsed as Record<string, unknown> };
  } catch {
    return null;
  }
}

export function rebuildFollowTradeUrl(region: string, league: string, query: unknown): string {
  const reg = region === '/br' ? '/br' : '';
  return `https://pathofexile2.com${reg}/trade/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(query))}`;
}

export function buildFollowSearchIdUrl(region: string, league: string, searchId: string): string {
  const reg = region === '/br' ? '/br' : '';
  return `https://pathofexile2.com${reg}/trade/search/poe2/${encodeURIComponent(league)}/${encodeURIComponent(searchId)}`;
}

// Encodes the inner Trade2 query locally as gzip + base64url (the H4sI... searchId format used by
// pathofexile2.com), requiring ZERO API calls to GGG to build a pre-filtered trade link.
export async function encodeFollowSearchId(bodyOrQuery: Record<string, unknown>): Promise<string> {
  if (typeof CompressionStream === 'undefined' || typeof TextEncoder === 'undefined') return '';
  try {
    const inner = bodyOrQuery['query'] && typeof bodyOrQuery['query'] === 'object' && !Array.isArray(bodyOrQuery['query'])
      ? bodyOrQuery['query']
      : bodyOrQuery;
    const rawBytes = new TextEncoder().encode(JSON.stringify(inner));
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    const reader = cs.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const readLoop = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
        }
      }
    })();
    await Promise.all([readLoop, writer.write(rawBytes).then(() => writer.close())]);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    // Match GGG's server gzip OS header byte (Unix = 0x03) so token starts with H4sIAAAAAAAAA...
    if (out.length >= 10) out[9] = 3;
    let bin = '';
    for (let i = 0; i < out.length; i++) {
      bin += String.fromCharCode(out[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  } catch {
    return '';
  }
}

export function relaxFollowTradeQuery(body: Record<string, unknown>): Record<string, unknown> | null {
  try {
    const clone = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
    const q = clone['query'] as Record<string, unknown> | undefined;
    const stats = q?.['stats'] as Record<string, unknown>[] | undefined;
    if (!Array.isArray(stats) || !stats.length) return null;
    const grp = stats[0];
    if (!grp || typeof grp !== 'object') return null;
    const type = grp['type'];
    const filters = grp['filters'];
    if (!Array.isArray(filters)) return null;

    if (type === 'count') {
      const val = grp['value'] as Record<string, unknown> | undefined;
      const min = typeof val?.['min'] === 'number' ? val['min'] : 0;
      if (min > 1) {
        grp['value'] = { ...val, min: min - 1 };
        return clone;
      }
      return null;
    }
    if (type === 'and' && filters.length >= 2) {
      grp['type'] = 'count';
      grp['value'] = { min: filters.length - 1 };
      return clone;
    }
    return null;
  } catch {
    return null;
  }
}

export function formatMinPrice(amount: number, currency: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const cur = String(currency || '').trim().toLowerCase();
  const short = CURRENCY_SHORT[cur] ?? (cur.slice(0, 4) || '?');
  const numStr = Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toString();
  return `${numStr} ${short}`;
}

export function extractMinPrice(fetched: unknown): { amount: number; currency: string; label: string } | null {
  const rows = Array.isArray(fetched)
    ? fetched
    : fetched && typeof fetched === 'object' && Array.isArray((fetched as Record<string, unknown>)['result'])
      ? ((fetched as Record<string, unknown>)['result'] as unknown[])
      : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const listing = (row as Record<string, unknown>)['listing'] as Record<string, unknown> | undefined;
    const price = listing?.['price'] as Record<string, unknown> | undefined;
    const amount = typeof price?.['amount'] === 'number' ? price['amount'] : Number(price?.['amount']);
    const currency = typeof price?.['currency'] === 'string' ? price['currency'].trim() : '';
    if (Number.isFinite(amount) && amount > 0 && currency) {
      return { amount, currency, label: formatMinPrice(amount, currency) };
    }
  }
  return null;
}
