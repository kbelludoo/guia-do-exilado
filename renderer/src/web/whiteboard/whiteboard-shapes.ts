import { isWbColor, clampWidth, type WbPoint, type WbShape } from './whiteboard-board';

export interface WbSize {
  w: number;
  h: number;
}

type Px = [number, number];

// A pen stroke keeps a point only after the mouse moved this far (page px): fewer changes to send to OBS.
const PEN_MIN_STEP = 2;
const PEN_POINTS_MAX = 4000;
// Eraser reach around a line, on top of half its width (page px).
const ERASE_TOLERANCE = 8;
const ELLIPSE_SEGMENTS = 48;
const ARROW_HEAD_SPREAD = 0.45;

const px = (p: WbPoint, s: WbSize): Px => [p[0] * s.w, p[1] * s.h];
const round = (n: number): number => Math.round(n * 10) / 10;
const fmt = (p: Px): string => `${round(p[0])} ${round(p[1])}`;

export function toFraction(x: number, y: number, s: WbSize): WbPoint {
  const fx = s.w > 0 ? x / s.w : 0;
  const fy = s.h > 0 ? y / s.h : 0;
  return [Math.max(0, Math.min(1, fx)), Math.max(0, Math.min(1, fy))];
}

export function appendPoint(points: readonly WbPoint[], p: WbPoint, s: WbSize, minStep = PEN_MIN_STEP): readonly WbPoint[] {
  if (points.length >= PEN_POINTS_MAX) return points;
  const last = points[points.length - 1];
  if (last) {
    const [ax, ay] = px(last, s);
    const [bx, by] = px(p, s);
    if (Math.hypot(bx - ax, by - ay) < minStep) return points;
  }
  return [...points, p];
}

function arrowHeadLength(width: number): number {
  return 10 + width * 2;
}

function arrowHead(from: Px, to: Px, width: number): [Px, Px] {
  const a = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const h = arrowHeadLength(width);
  return [
    [to[0] - h * Math.cos(a - ARROW_HEAD_SPREAD), to[1] - h * Math.sin(a - ARROW_HEAD_SPREAD)],
    [to[0] - h * Math.cos(a + ARROW_HEAD_SPREAD), to[1] - h * Math.sin(a + ARROW_HEAD_SPREAD)],
  ];
}

// Every shape is one SVG path: one element each on the page and in OBS.
export function shapePath(shape: WbShape, s: WbSize): string {
  const pts = shape.points.map((p) => px(p, s));
  if (!pts.length) return '';
  const a = pts[0];
  const b = pts[pts.length - 1];
  switch (shape.kind) {
    case 'pen':
      // A single click still leaves a dot (round caps on a tiny segment).
      if (pts.length === 1) return `M${fmt(a)} L${fmt([a[0] + 0.1, a[1]])}`;
      return 'M' + pts.map(fmt).join(' L');
    case 'arrow': {
      const [l, r] = arrowHead(a, b, shape.width);
      return `M${fmt(a)} L${fmt(b)} M${fmt(l)} L${fmt(b)} L${fmt(r)}`;
    }
    case 'rect': {
      const x1 = Math.min(a[0], b[0]);
      const y1 = Math.min(a[1], b[1]);
      const x2 = Math.max(a[0], b[0]);
      const y2 = Math.max(a[1], b[1]);
      return `M${fmt([x1, y1])} H${round(x2)} V${round(y2)} H${round(x1)} Z`;
    }
    case 'ellipse': {
      const cx = (a[0] + b[0]) / 2;
      const cy = (a[1] + b[1]) / 2;
      const rx = Math.abs(b[0] - a[0]) / 2;
      const ry = Math.abs(b[1] - a[1]) / 2;
      return `M${fmt([cx - rx, cy])} A${round(rx)} ${round(ry)} 0 1 0 ${fmt([cx + rx, cy])} A${round(rx)} ${round(ry)} 0 1 0 ${fmt([cx - rx, cy])} Z`;
    }
  }
}

// The lines the eraser can touch, in page px.
function shapeOutline(shape: WbShape, s: WbSize): Px[][] {
  const pts = shape.points.map((p) => px(p, s));
  if (!pts.length) return [];
  const a = pts[0];
  const b = pts[pts.length - 1];
  switch (shape.kind) {
    case 'pen':
      return [pts];
    case 'arrow': {
      const [l, r] = arrowHead(a, b, shape.width);
      return [[a, b], [l, b, r]];
    }
    case 'rect':
      return [[[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]]];
    case 'ellipse': {
      const cx = (a[0] + b[0]) / 2;
      const cy = (a[1] + b[1]) / 2;
      const rx = Math.abs(b[0] - a[0]) / 2;
      const ry = Math.abs(b[1] - a[1]) / 2;
      const ring: Px[] = [];
      for (let i = 0; i <= ELLIPSE_SEGMENTS; i++) {
        const t = (i / ELLIPSE_SEGMENTS) * Math.PI * 2;
        ring.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
      }
      return [ring];
    }
  }
}

function segmentDistance(p: Px, a: Px, b: Px): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function lineDistance(p: Px, line: Px[]): number {
  if (line.length === 1) return Math.hypot(p[0] - line[0][0], p[1] - line[0][1]);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, segmentDistance(p, line[i - 1], line[i]));
  return best;
}

// Topmost shape under the page point, or null.
export function hitShape(shapes: readonly WbShape[], x: number, y: number, s: WbSize, tolerance = ERASE_TOLERANCE): number | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    const reach = shape.width / 2 + tolerance;
    if (shapeOutline(shape, s).some((line) => lineDistance([x, y], line) <= reach)) return shape.id;
  }
  return null;
}

// Standalone picture of the drawing (saved as PNG); colors outside the palette are left out.
export function boardSvg(shapes: readonly WbShape[], s: WbSize): string {
  const w = Math.max(1, Math.round(s.w));
  const h = Math.max(1, Math.round(s.h));
  const paths = shapes
    .filter((sh) => isWbColor(sh.color))
    .map((sh) => `<path d="${shapePath(sh, s)}" stroke="${sh.color}" stroke-width="${clampWidth(sh.width)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${paths}</svg>`;
}
