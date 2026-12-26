import type { ParsedItem } from '../../../parser/item-parser';
import { augCategoryOf } from '../filters/item-classes';
import { lineText } from '../filters/util';
import type { Augment } from '../trade/price-data.service';
import { normalizeStat } from '../trade/stat-match';

interface Line {
  key: string;
  values: number[];
}

const MAX_RUNES = 6;
const TOLERANCE = 0.01;

const isTimes = (line: number[], rune: number[], k: number): boolean => line.length === rune.length && line.every((v, i) => Math.abs(v - rune[i] * k) <= TOLERANCE);

// Fewest runes (equal or not) that add up to the line; null = none do.
function fewest(line: number[], runes: number[][], from = 0, left = MAX_RUNES): number | null {
  if (line.every((v) => Math.abs(v) <= TOLERANCE)) return 0;
  if (!left) return null;
  let best: number | null = null;
  for (let i = from; i < runes.length; i++) {
    const rest = line.map((v, n) => v - runes[i][n]);
    if (rest.some((v) => v < -TOLERANCE)) continue;
    const more = fewest(rest, runes, i, left - 1);
    if (more !== null && (best === null || more + 1 < best)) best = more + 1;
  }
  return best;
}

// The game sums runes with the same effect in one line, and a rune with several effects fills several lines.
function socketedCount(item: ParsedItem, augments: Augment[]): number {
  const cat = augCategoryOf(item.itemClass);
  let lines: Line[] = item.mods.filter((m) => m.kind === 'rune').flatMap((m) => m.lines.map((parts) => normalizeStat(lineText(parts))));
  const pool = augments.map((a) =>
    // The data has ranges (min, max): only the first numbers, one per "#" of the text, count.
    a.effects.filter((e) => !!cat && e.cats.includes(cat)).map((e): Line => ({ key: normalizeStat(e.text).key, values: e.values.slice(0, (e.text.match(/#/g) ?? []).length) })),
  );
  let count = 0;
  for (const effects of pool.filter((e) => e.length > 1).sort((a, b) => b.length - a.length)) {
    for (let k = MAX_RUNES; k > 0; k--) {
      const used = effects.map((e) => lines.find((l) => l.key === e.key && isTimes(l.values, e.values, k)));
      if (used.some((l) => !l)) continue;
      lines = lines.filter((l) => !used.includes(l));
      count += k;
      break;
    }
  }
  const single = pool.flat();
  for (const line of lines) {
    const runes = single.filter((e) => e.key === line.key && e.values.length === line.values.length && e.values.some((v) => v > 0)).map((e) => e.values);
    // An unknown line, or one without a number, is one rune.
    count += (line.values.length ? fewest(line.values, runes) : null) ?? 1;
  }
  return count;
}

export function emptySockets(item: ParsedItem, augments: Augment[]): number {
  // Only "S" takes runes ("J" holds jewels).
  const total = (item.sockets?.match(/S/g) ?? []).length;
  if (!item.mods.some((m) => m.kind === 'rune')) return total;
  return Math.max(0, total - socketedCount(item, augments));
}
