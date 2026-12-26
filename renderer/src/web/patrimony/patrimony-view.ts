// Pure helpers of the Net worth tab (totals per tab and type, chart points); values in Divine.
import type { PatrimonyItem, PatrimonyPoint } from '../../../../ipc/types';

export const ACCOUNT_RE = /^[^#\s][^#]{1,40}#\d{4}$/;
export const UNPRICED = 'none';

export interface TabRow {
  name: string;
  icon: string;
  // Most valuable item, when it is the one in the picture.
  top: string;
  items: number;
  unpriced: number;
  value: number;
  on: boolean;
}

export interface KindChip {
  id: string;
  // Picture of its most valuable item.
  icon: string;
  value: number;
  count: number;
}

export const kindGroup = (it: PatrimonyItem): string => (it.price == null ? UNPRICED : it.kind || UNPRICED);
export const itemTotal = (it: PatrimonyItem): number => (it.price == null ? 0 : it.price * it.qty);

export function tabRows(items: readonly PatrimonyItem[], off: readonly string[], iconOf: (it: PatrimonyItem) => string = (it) => it.icon): TabRow[] {
  const skip = new Set(off);
  const map = new Map<string, TabRow & { best: number; max: number }>();
  for (const it of items) {
    let t = map.get(it.tab);
    if (!t) map.set(it.tab, (t = { name: it.tab, icon: '', top: '', items: 0, unpriced: 0, value: 0, on: !skip.has(it.tab), best: -1, max: 0 }));
    t.items += 1;
    if (it.price == null) t.unpriced += 1;
    const v = itemTotal(it);
    t.value += v;
    t.max = Math.max(t.max, v);
    // The tab shows the picture of its most valuable item.
    const icon = v > t.best ? iconOf(it) : '';
    if (icon) {
      t.best = v;
      t.icon = icon;
      t.top = v > 0 ? it.name : '';
    }
  }
  return [...map.values()].map(({ best, max, ...t }) => ({ ...t, top: best === max ? t.top : '' })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

export function chips(items: readonly PatrimonyItem[], off: readonly string[], iconOf: (it: PatrimonyItem) => string = (it) => it.icon): { total: number; unpriced: number; kinds: KindChip[] } {
  const skip = new Set(off);
  const map = new Map<string, KindChip & { best: number }>();
  let total = 0;
  let unpriced = 0;
  for (const it of items) {
    if (skip.has(it.tab)) continue;
    const id = kindGroup(it);
    if (id === UNPRICED) {
      unpriced += 1;
      continue;
    }
    const v = itemTotal(it);
    total += v;
    const c = map.get(id) ?? { id, icon: '', value: 0, count: 0, best: -1 };
    c.value += v;
    c.count += 1;
    const icon = v > c.best ? iconOf(it) : '';
    if (icon) {
      c.best = v;
      c.icon = icon;
    }
    map.set(id, c);
  }
  return { total, unpriced, kinds: [...map.values()].map(({ best: _best, ...c }) => c).sort((a, b) => b.value - a.value) };
}

export interface ItemFilter {
  // '' = every tab that counts.
  tab: string;
  kind: string;
  showUnpriced: boolean;
}

// An open tab shows everything in it, even when it is out of the total.
export function visibleItems(items: readonly PatrimonyItem[], off: readonly string[], f: ItemFilter): PatrimonyItem[] {
  if (f.tab) return items.filter((it) => it.tab === f.tab).sort(byTotal);
  const skip = new Set(off);
  return items.filter((it) => !skip.has(it.tab) && (f.showUnpriced || f.kind === UNPRICED || it.price != null) && (!f.kind || kindGroup(it) === f.kind)).sort(byTotal);
}

function byTotal(a: PatrimonyItem, b: PatrimonyItem): number {
  return itemTotal(b) - itemTotal(a) || (a.price == null ? 1 : 0) - (b.price == null ? 1 : 0) || a.name.localeCompare(b.name);
}

// Covers the rounding of the saved values.
const SAME_DIV = 0.02;

// Every point counted with the tabs that are in the total now, so leaving a tab out never looks like a loss.
// Old points only have a total: they stay while it was made with those same tabs.
export function valueHistory(history: readonly PatrimonyPoint[], off: readonly string[]): { at: number; div: number }[] {
  const skip = new Set(off);
  const all = history.map((p) => ({ at: p.at, div: p.tabs ? p.tabs.reduce((sum, [tab, div]) => (skip.has(tab) ? sum : sum + div), 0) : p.div }));
  const first = history.findIndex((p) => p.tabs);
  if (first < 0 || Math.abs(all[first].div - history[first].div) <= SAME_DIV) return all;
  return all.slice(first);
}

// Change since the previous update. Null when the reading on screen gave no point (incomplete or over the limit): its total is not the last one here.
export function valueDelta(values: readonly { at: number; div: number }[], readingAt: number): { div: number; at: number } | null {
  if (values.length < 2) return null;
  const last = values[values.length - 1];
  const prev = values[values.length - 2];
  if (last.at !== readingAt) return null;
  // Rounded as shown, so a tiny change is not a coloured "-0.0".
  return { div: Math.round((last.div - prev.div) * 10) / 10 || 0, at: prev.at };
}

// Text key shown where the chart would be.
export function chartNote(s: { history: readonly PatrimonyPoint[]; capped: boolean }): string {
  if (s.history.length > 1) return 'pat.chart.none';
  return s.capped ? 'pat.chart.capped' : 'pat.chart.first';
}

// Polyline points in a 400 x 58 box (one point per update).
export const CHART_H = 58;
export function sparkPoints(values: readonly number[], w = 400, h = CHART_H, pad = 4): string {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  return values.map((v, i) => `${Math.round((i / (values.length - 1)) * w)},${Math.round(h - pad - ((v - min) / span) * (h - 2 * pad))}`).join(' ');
}

// A type filter whose items all went away (tab unchecked, no unpriced left) falls back to all.
export function activeKind(kind: string, sums: { unpriced: number; kinds: readonly KindChip[] }): string {
  if (!kind) return '';
  if (kind === UNPRICED) return sums.unpriced > 0 ? kind : '';
  return sums.kinds.some((c) => c.id === kind) ? kind : '';
}
