// Pure helpers for the Alt+B card and the stage notice (no Angular, no bridge).
import type { FollowStage } from '../../../background/models';
import { diffStages } from '../follow-stage';

export type GemColor = 'red' | 'green' | 'blue' | 'white';

// Same rule as currentStageIndex, from the start levels the main window already worked out.
export function levelStageIndex(starts: readonly (number | null)[], level: number | null): number {
  if (!starts.length) return -1;
  let best = -1;
  let bestStart = -Infinity;
  starts.forEach((start, i) => {
    if (start == null || level == null || start > level) return;
    if (start >= bestStart) {
      best = i;
      bestStart = start;
    }
  });
  return best >= 0 ? best : 0;
}

// First start level above this stage's own start (stages may be out of order).
export function nextStart(starts: readonly (number | null)[], index: number): number | null {
  const own = starts[index];
  if (own == null) return null;
  let next: number | null = null;
  for (const s of starts) if (s != null && s > own && (next == null || s < next)) next = s;
  return next;
}

// 0..1 between this stage's start and the next one; null when either is unknown.
export function stageProgress(start: number | null, next: number | null, level: number | null): number | null {
  if (start == null || next == null || level == null || next <= start) return null;
  return Math.max(0, Math.min(1, (level - start) / (next - start)));
}

export interface StageStep {
  title: string;
  // The title without its last "(...)", to fit under the dot.
  label: string;
  // Share of the way to the next stage already done.
  fill: number;
  reached: boolean;
}

// The line of stages on top of the card: full up to where the player is, partly on to the next.
export function stageSteps(stages: readonly FollowStage[], starts: readonly (number | null)[], here: number, level: number | null): StageStep[] {
  return stages.map((s, i) => ({
    title: s.title,
    label: s.title.replace(/\s*\([^)]*\)\s*$/, ''),
    fill: i < here ? 1 : i === here ? (stageProgress(starts[i] ?? null, nextStart(starts, i), level) ?? 0) : 0,
    reached: i <= here,
  }));
}

export interface StageChange {
  added: Set<string>;
  removed: string[];
  addedNodes: number;
}

// base = the stage it is compared with, worked out by the main window (-1 = none).
export function stageChange(stages: readonly FollowStage[], index: number, base: number): StageChange {
  const cur = stages[index];
  if (!cur) return { added: new Set(), removed: [], addedNodes: 0 };
  const diff = diffStages(stages[base] ?? null, cur);
  return { added: new Set(diff.addedGems), removed: diff.removedGems, addedNodes: diff.addedNodes };
}

export interface NextSummary {
  skill: string;
  otherGems: number;
  points: number;
}

// What the stage after `index` brings: its first new skill gem, how many other gems and passive points.
export function nextSummary(stages: readonly FollowStage[], index: number, isSupport: (name: string) => boolean): NextSummary | null {
  if (index < 0 || index + 1 >= stages.length) return null;
  const diff = diffStages(stages[index], stages[index + 1]);
  const skill = diff.addedGems.find((n) => !isSupport(n)) ?? '';
  return { skill, otherGems: diff.addedGems.length - (skill ? 1 : 0), points: diff.addedNodes };
}

export function gemColor(value: unknown): GemColor {
  return value === 'red' || value === 'green' || value === 'blue' ? value : 'white';
}
