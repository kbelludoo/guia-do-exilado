const RADIUS = 45;
const LENGTH = 2 * Math.PI * RADIUS;

export interface ProgressArc {
  dash: string;
  tip: { x: number; y: number } | null;
}

// Arc from 12 o'clock, clockwise, in a 100x100 box; the tip marks where it stops (none when empty or full).
export function progressArc(value: number): ProgressArc {
  const v = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  const angle = v * 2 * Math.PI;
  return {
    dash: `${(LENGTH * v).toFixed(2)} ${LENGTH.toFixed(2)}`,
    tip: v > 0 && v < 1 ? { x: 50 + RADIUS * Math.sin(angle), y: 50 - RADIUS * Math.cos(angle) } : null,
  };
}
