// Minimum Modifier Level: at or above it, or the best tier (for the item level) of a type with none that high.
import { variantOf } from '../../renderer/src/web/craft/craft-engine.ts';

export function minLevelOk(row, min, rows, ilvl) {
  if (row.lvl >= min) return true;
  const type = (r) => r.fam + '|' + r.gen + '|' + variantOf(r);
  const own = rows.filter((r) => r.w > 0 && r.lvl <= ilvl && type(r) === type(row));
  return own.every((r) => r.lvl <= row.lvl);
}
