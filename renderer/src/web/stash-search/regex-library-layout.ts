// Places the category boxes in columns from their closed size, so opening the details of a search never moves a box to another column.
interface Sized {
  id: string;
  rows: number;
}

export interface BoxColumn {
  span: number;
  ids: string[];
}

// Title and gap of a box, in rows.
const BOX_EXTRA = 1.6;

function pack(groups: readonly Sized[], cols: number): { ids: string[]; height: number }[] {
  const out = Array.from({ length: Math.min(cols, groups.length) }, () => ({ ids: [] as string[], height: 0 }));
  for (const g of groups) {
    const col = out.reduce((a, b) => (b.height < a.height ? b : a));
    col.ids.push(g.id);
    col.height += g.rows + BOX_EXTRA;
  }
  return out;
}

const tallest = (cols: readonly { height: number }[]): number => Math.max(0, ...cols.map((c) => c.height));

// The biggest box may take more than one column when that makes the page shorter.
export function placeBoxes(groups: readonly Sized[], cols: number): BoxColumn[] {
  if (!groups.length) return [];
  if (groups.length === 1) return [{ span: cols, ids: [groups[0].id] }];
  const packed = pack(groups, cols);
  let best: BoxColumn[] = packed.map((c) => ({ span: 1, ids: c.ids }));
  let height = tallest(packed);
  const big = groups.reduce((a, b) => (b.rows > a.rows ? b : a));
  const rest = groups.filter((g) => g !== big);
  for (let span = 2; span < cols; span++) {
    const side = pack(rest, cols - span);
    const h = Math.max(Math.ceil(big.rows / span) + BOX_EXTRA, tallest(side));
    if (h >= height) continue;
    height = h;
    best = [{ span, ids: [big.id] }, ...side.map((c) => ({ span: 1, ids: c.ids }))];
  }
  const order = (c: BoxColumn): number => groups.findIndex((g) => g.id === c.ids[0]);
  return best.sort((a, b) => order(a) - order(b));
}

// Even parts, the first ones with the extra item; with few items the last parts stay empty, so the columns still line up.
export function splitRows<T>(items: readonly T[], parts: number): T[][] {
  const n = Math.max(1, parts);
  const size = Math.floor(items.length / n);
  const extra = items.length % n;
  return Array.from({ length: n }, (_, i) => {
    const start = i * size + Math.min(i, extra);
    return items.slice(start, start + size + (i < extra ? 1 : 0));
  });
}
