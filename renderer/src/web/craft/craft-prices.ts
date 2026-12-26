// Material prices kept between visits, tied to the league they came from.
export interface MaterialInfo {
  icon: string;
  // null = no quote.
  ex: number | null;
}

export interface CraftPrices {
  at: number;
  league: string;
  ex: number;
  info: Record<string, MaterialInfo>;
}

const CACHE_MS = 6 * 60 * 60 * 1000;

// Null when old, damaged, or saved before the league was kept.
export function readPrices(text: string | null, now: number): CraftPrices | null {
  try {
    const c = JSON.parse(text ?? 'null') as Partial<CraftPrices> | null;
    if (!c?.info || !c.league || typeof c.at !== 'number' || now - c.at >= CACHE_MS) return null;
    return { at: c.at, league: c.league, ex: c.ex ?? 0, info: c.info };
  } catch {
    return null;
  }
}

// Another league: the pictures are the same, the prices are not.
export function withoutPrices(info: Record<string, MaterialInfo>): Record<string, MaterialInfo> {
  return Object.fromEntries(Object.entries(info).map(([name, m]) => [name, { icon: m.icon, ex: null }]));
}
