// Pure functions (tested by scripts/test-zone-layouts.mjs).

type LabelTone = 'white' | 'grey' | 'cyan' | 'green' | 'yellow';

// Box in the 600 px drawing; {..} = highlighted part; [[Name]] = official game name.
export interface LayoutLabel {
  box: [number, number, number, number];
  tone?: LabelTone;
  hl?: LabelTone;
  en: string;
  pt: string;
  align?: 'left' | 'center';
}

export interface AreaLayouts {
  variants: string[];
  labels?: Record<string, LayoutLabel[]>;
}

export interface LayoutIndex {
  areas: Record<string, AreaLayouts>;
}

// Percentages of the tile; font size in cqw (tile width = 100cqw).
export interface LabelView {
  left: number;
  top: number;
  size: number;
  centred: boolean;
  tone: LabelTone;
  hl: LabelTone;
  parts: { text: string; hl: boolean }[];
}

const SIZE = 600;
/** Average glyph width in em of the bold label font (to fit a longer translation). */
const GLYPH_EM = 0.56;
const LEGEND_COLUMN: [number, number] = [115, 140];

// The log's odd ids ("c_g2_9_2_") lose the prefix and the last "_".
export function normalizeAreaId(id: string | null | undefined): string {
  return String(id || '')
    .trim()
    .toLowerCase()
    .replace(/^c_/, '')
    .replace(/_+$/, '');
}

// Numbers first (1, 2, 10), then letters (x = other layouts, y = generic).
function compareVariants(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

// '' = first level ('1', '2', 'x'); '1' → '1_1', '1_2'...
export function childrenOf(variants: readonly string[], parent: string): string[] {
  const depth = parent ? parent.split('_').length : 0;
  return variants
    .filter((v) => v.split('_').length === depth + 1 && (parent === '' || v.startsWith(parent + '_')))
    .sort(compareVariants);
}

function depthOf(id: string): number {
  return id ? id.split('_').length : 0;
}

// Legend drawings are "x" parts only: they explain a whole level.
export function isLegend(id: string): boolean {
  return !!id && id.split('_').every((p) => p === 'x');
}

function legendAt(variants: readonly string[], depth: number): string | null {
  return variants.find((v) => isLegend(v) && depthOf(v) === depth) ?? null;
}

// When the choice has nothing under it: the choice itself plus its own level's legend.
export function viewOf(variants: readonly string[], node: string): { options: string[]; legend: string | null; leaf: boolean } {
  const options = childrenOf(variants, node).filter((v) => !isLegend(v));
  const onlyFinal = options.length === 1 && childrenOf(variants, options[0]).every(isLegend);
  if (onlyFinal) return { options, legend: legendAt(variants, depthOf(options[0])), leaf: true };
  if (options.length || !node) return { options, legend: legendAt(variants, depthOf(node) + 1), leaf: false };
  return { options: [node], legend: legendAt(variants, depthOf(node)), leaf: true };
}

export function variantNumber(id: string): string {
  const parts = id.split('_');
  return parts[parts.length - 1];
}

// The drawings may change in an update.
export function validPath(variants: readonly string[], path: readonly string[]): string[] {
  const out: string[] = [];
  let parent = '';
  for (const step of path) {
    if (!childrenOf(variants, parent).includes(step)) break;
    out.push(step);
    parent = step;
  }
  return out;
}

// Same area with the same seed is the same map.
export function pickKey(areaId: string, seed: string): string {
  return `${normalizeAreaId(areaId)}|${seed || ''}`;
}

// Insertion order is the age.
export function trimOldest<T>(map: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= max) return map;
  return Object.fromEntries(keys.slice(keys.length - max).map((k) => [k, map[k]]));
}

export function splitHighlight(text: string): { text: string; hl: boolean }[] {
  const parts: { text: string; hl: boolean }[] = [];
  const re = /\{(.+?)\}/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index), hl: false });
    parts.push({ text: m[1], hl: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hl: false });
  return parts;
}

// Same height as the original; legend lines stay left, middle lines centred; a longer translation shrinks to fit.
export function labelView(label: LayoutLabel, lang: 'pt' | 'en', gameName: (en: string) => string): LabelView {
  const raw = lang === 'pt' ? label.pt : label.en;
  const text = raw.replace(/\[\[(.+?)\]\]/g, (_m, name: string) => gameName(name));
  const [x0, y0, x1, y1] = label.box;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const legendColumn = x0 >= LEGEND_COLUMN[0] && x0 <= LEGEND_COLUMN[1];
  const centred = label.align ? label.align === 'center' : !legendColumn && Math.abs(cx - SIZE / 2) < 40;
  const room = centred ? 2 * Math.min(cx, SIZE - cx) - 16 : SIZE - 8 - x0;
  const len = Math.max(1, text.replace(/[{}]/g, '').length);
  const size = Math.min(h * 0.95, room / (GLYPH_EM * len));
  return {
    left: ((centred ? cx : x0) / SIZE) * 100,
    top: ((y0 + y1) / 2 / SIZE) * 100,
    size: (size / SIZE) * 100,
    centred,
    tone: label.tone || 'white',
    hl: label.hl || 'cyan',
    parts: splitHighlight(text),
  };
}

export interface Turn {
  r: number;
  f: boolean;
}

// The config file can be edited by hand: bad values mean no turn.
export function asTurn(t: unknown): Turn {
  const v = (t ?? {}) as Partial<Record<keyof Turn, unknown>>;
  const r = Number.isInteger(v.r) ? (((v.r as number) % 4) + 4) % 4 : 0;
  return { r, f: v.f === true };
}

// The mirror is applied before the turn, so a turned drawing needs the opposite turn to swap left and right on screen.
export function flipped(t: Turn): Turn {
  return { r: (4 - t.r) % 4, f: !t.f };
}

export function turnCss(saved: Turn | undefined): string {
  const t = asTurn(saved);
  if (!t.r && !t.f) return '';
  return `rotate(${t.r * 90}deg)${t.f ? ' scaleX(-1)' : ''}`;
}
