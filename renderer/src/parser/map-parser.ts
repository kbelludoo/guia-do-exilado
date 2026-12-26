import type { ParsedItem } from './item-parser';
import { MAP_MOD_LABELS, type MapModType } from '../web/map-check/map-mods-pt';

export interface MapModDef {
  id: string;
  type: MapModType;
  patterns: string[][];
  ptPatterns?: string[][];
  prop?: string;
  legacy?: boolean;
}

export interface MapModHit {
  id: string;
  type: MapModType;
  label: string;
  value: string;
  rank: number;
  // 0 none, 1 desirable, 2 priority.
  interest?: number;
}

export interface MapInfo {
  name: string;
  tier?: number;
  summary: { value: string; prop: string; ok?: boolean }[];
  mods: MapModHit[];
  // Every mod found, hidden ones included (the search still sees them).
  ids: string[];
  unknown: string[];
  unidentified: boolean;
  corrupted: boolean;
  sanctified: boolean;
}

const SUMMARY = new Set([
  'Item Quantity',
  'Item Rarity',
  'Monster Pack Size',
  'Pack Size',
  'Monster Rarity',
  'Monster Effectiveness',
  'Waystone Drop Chance',
  'Revives Available',
]);

function normalizeModLine(line: string): string {
  return line
    .toLowerCase()
    .replace(/\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g, '')
    .replace(/[+-]?\d+(?:\.\d+)?%?/g, '#')
    // A translated line with no number leaves the template's "#%" over.
    .replace(/#%/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function numbers(line: string): string[] {
  return [...line.replace(/\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g, '').matchAll(/[+-]?\d+(?:\.\d+)?%?/g)].map((m) => m[0]);
}

function lineMatches(norm: string, pattern: string): boolean {
  const p = normalizeModLine(pattern);
  return norm === p || (!p.includes('#') && norm.includes(p));
}

const OPPOSITE: Record<string, string> = { less: 'more', more: 'less', reduced: 'increased', increased: 'reduced' };

// The trade site (and so a translated Portuguese copy) keeps some stats in the opposite form: "-20% more" = "20% less".
function flippedNorm(line: string): string {
  return /(^|\s)-\d/.test(line) ? normalizeModLine(line).replace(/\b(less|more|reduced|increased)\b/g, (w) => OPPOSITE[w]) : '';
}

// ranks: rating of each ID (0-4); hidden: IDs the player chose to hide.
export function parseMap(
  item: ParsedItem,
  defs: MapModDef[],
  ranks: (id: string) => number,
  hidden: (id: string) => boolean,
  label: (id: string) => string = (id) => MAP_MOD_LABELS[id] ?? id,
): MapInfo {
  const tierProp = item.properties.find((p) => p.label === 'Waystone Tier');
  const tierMatch = /Tier (\d+)/.exec(item.base || item.name);
  const info: MapInfo = {
    name: item.name,
    tier: tierProp ? parseInt(tierProp.value, 10) : tierMatch ? Number(tierMatch[1]) : undefined,
    summary: item.properties.filter((p) => SUMMARY.has(p.label)).map((p) => ({ value: p.value, prop: p.label })),
    mods: [],
    ids: [],
    unknown: [],
    unidentified: item.unidentified,
    corrupted: item.corrupted,
    sanctified: item.sanctified,
  };

  const found = new Map<string, MapModHit>();
  for (const mod of item.mods) {
    if (mod.kind === 'implicit') continue;
    const lines = mod.lines.map((parts) => parts.map((p) => p.text ?? p.shown ?? '').join(''));
    const norms = lines.map(normalizeModLine);
    const flipped = lines.map(flippedNorm);
    const at = (part: string) => norms.findIndex((n, i) => lineMatches(n, part) || (!!flipped[i] && lineMatches(flipped[i], part)));
    // The definition that explains the most lines wins: "Area contains # additional Abysses" alone is 302, but it is also the last line of 304.
    let best: { def: MapModDef; pat: string[]; idx: number[] } | null = null;
    for (const def of defs) {
      // A Portuguese line the trade site does not know arrives untranslated.
      for (const pat of [...def.patterns, ...(def.ptPatterns ?? [])]) {
        if (best && pat.length <= best.idx.length) continue;
        const idx = pat.map(at);
        if (idx.some((i) => i < 0)) continue;
        best = { def, pat, idx };
      }
    }
    if (best) {
      const { def, pat, idx } = best;
      const value = idx.flatMap((i, k) => numbers(lines[i]).slice(0, Math.max(1, pat[k].split('#').length - 1))).join('/');
      if (!info.ids.includes(def.id)) info.ids.push(def.id);
      if (!hidden(def.id)) {
        const prev = found.get(def.id);
        found.set(def.id, {
          id: def.id,
          type: def.type,
          label: label(def.id),
          value: prev?.value && value ? prev.value + ' + ' + value : value || prev?.value || '',
          rank: ranks(def.id),
        });
      }
    } else if (lines.length) info.unknown.push(lines.join(' / '));
  }

  info.mods = [...found.values()].sort((a, b) => b.rank - a.rank || a.label.localeCompare(b.label));
  return info;
}
