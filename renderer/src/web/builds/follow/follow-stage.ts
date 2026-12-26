// Which stage of a followed build fits the character level. Pure: shared by the My build page, the Alt+B card and the notice.
import type { FollowStage } from '../../../../../ipc/models';

export interface AreaLevel {
  act: number;
  levelMin?: number | null;
}

// Act N starts at the lowest area level of that act (act 1 at level 1); acts without area levels stay unknown.
export function actStarts(areas: readonly AreaLevel[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const a of areas) {
    if (a.levelMin == null || !Number.isFinite(a.levelMin)) continue;
    const lv = Math.max(1, Math.floor(a.levelMin));
    const cur = out.get(a.act);
    if (cur == null || lv < cur) out.set(a.act, lv);
  }
  if (out.has(1)) out.set(1, 1);
  return out;
}

export function stageStart(stage: FollowStage, acts: ReadonlyMap<number, number>): number | null {
  if (stage.userLevel != null) return stage.userLevel;
  if (stage.level != null) return stage.level;
  if (stage.act != null) return acts.get(stage.act) ?? null;
  return null;
}

// Where the character is: its level and the furthest act it entered (from the log areas; null = not known yet).
export interface StageProgress {
  level: number | null;
  act?: number | null;
}

// Interludes come after act 4; maps and the endgame town count as past every act.
const INTERLUDE_ACT = 5;
const ENDGAME_ACT = 9;
const RE_ENDGAME_TITLE = /end\s*game|atlas|\bmaps?\b|mapping/i;
// Maps open at this level; a stage that starts before it belongs to the campaign.
const ENDGAME_LEVEL = 65;
const RE_OPTIONAL = /opcional|optional|alternativ/i;
const RE_SWAP = /\bswap\b/i;

export function areaAct(areaId: string | null | undefined): number | null {
  const id = String(areaId || '');
  if (/^map/i.test(id) || /^g_endgame/i.test(id)) return ENDGAME_ACT;
  const g = /^g(\d)_/i.exec(id);
  if (g) return Number(g[1]);
  return /^p\d_/i.test(id) ? INTERLUDE_ACT : null;
}

const progressOf = (p: StageProgress | number | null): StageProgress => (p != null && typeof p === 'object' ? p : { level: p, act: null });

const isEndgame = (s: FollowStage): boolean => !s.skipped && s.level == null && s.act == null && RE_ENDGAME_TITLE.test(s.title);

// The first stage named after the endgame ("Early Endgame", "Maps") starts there; some creators list the final ones before the acts.
function endgameIndex(stages: readonly FollowStage[]): number {
  const lastAct = stages.reduce((last, s, i) => (s.act != null ? i : last), -1);
  const after = stages.findIndex((s, i) => i > lastAct && isEndgame(s));
  const at = after >= 0 ? after : stages.findIndex(isEndgame);
  // A level typed by the player is when it starts, not when the maps open.
  return at >= 0 && stages[at].userLevel == null ? at : -1;
}

const TIERS: readonly RegExp[] = [/early|starter/i, /\bmid\b/i, /\blate\b/i, /high/i, /mirror/i];
const LEVELING = /\b(levell?ing|campaign|campanha)\b/i;
const tierOf = (s: FollowStage): number => TIERS.findIndex((re) => re.test(s.title));
// "1-20 points" and "4 link start" are named after how far the character is: with a low number, also the campaign.
const AMOUNT = /^\W*(\d+)(?:\s*(?:-|–|ao|a|to)\s*\d+)?[\s-]*(?:(links?)|points?|pontos?)\b/i;
// Five and six links are the finished build.
const ENDGAME_LINKS = 5;

function isLeveling(s: FollowStage): boolean {
  if (LEVELING.test(s.title)) return true;
  const amount = AMOUNT.exec(s.title);
  if (!amount || RE_ENDGAME_TITLE.test(s.title) || tierOf(s) > 0) return false;
  return Number(amount[1]) < (amount[2] ? ENDGAME_LINKS : ENDGAME_LEVEL);
}

// Creators who list the finished build first: those stages go after the campaign ones, cheapest first. A level typed by the player never moves a stage.
export function progressionOrder(stages: readonly FollowStage[]): FollowStage[] {
  const first = stages.findIndex((s) => s.act != null || (s.level != null && s.level < ENDGAME_LEVEL));
  if (first <= 0) return [...stages];
  const ahead = stages.slice(0, first);
  if (ahead.some(isLeveling)) return [...stages];
  const from = tierOf(ahead[0]);
  const to = tierOf(ahead[ahead.length - 1]);
  return [...stages.slice(first), ...(from > to && to >= 0 ? ahead.reverse() : ahead)];
}

function isCampaign(s: FollowStage, acts: ReadonlyMap<number, number>): boolean {
  return s.act != null || (stageStart(s, acts) ?? Infinity) < ENDGAME_LEVEL;
}

// Order of the stages; acts past the known ones (act 5 = interludes) go after the last known act.
function stageRank(stages: readonly FollowStage[], i: number, acts: ReadonlyMap<number, number>): number | null {
  const s = stages[i];
  const start = stageStart(s, acts);
  if (start != null) return start;
  if (s.act != null && acts.size) return Math.max(...acts.values()) + s.act;
  if (i !== endgameIndex(stages)) return null;
  // Right after the campaign and the stages before it, so a later "Level 90+" still wins once reached.
  const before = stages.map((o, j) => (j !== i && (j < i || isCampaign(o, acts)) ? stageRank(stages, j, acts) : null)).filter((r): r is number => r != null);
  return before.length ? Math.max(...before) + 0.5 : 0.5;
}

// Level stages by level; act stages by the act the character entered (by level while no area was read); the endgame stage in the endgame.
function reached(stages: readonly FollowStage[], i: number, p: StageProgress, acts: ReadonlyMap<number, number>): boolean {
  const s = stages[i];
  if (s.userLevel != null || s.level != null) return p.level != null && (stageStart(s, acts) ?? Infinity) <= p.level;
  const act = p.act ?? null;
  if (s.act != null) {
    if (act != null) return act >= s.act;
    const start = acts.get(s.act);
    return start != null && p.level != null && start <= p.level;
  }
  return i === endgameIndex(stages) && act != null && act >= ENDGAME_ACT;
}

// A side branch: named optional, or a "swap" next to a main stage with the same start ("Act 4 - Temp Swap" alone is the main one).
function isOptional(stages: readonly FollowStage[], i: number, ranks: readonly (number | null)[]): boolean {
  if (RE_OPTIONAL.test(stages[i].title)) return true;
  if (!RE_SWAP.test(stages[i].title) || ranks[i] == null) return false;
  return stages.some((s, j) => j !== i && !s.skipped && ranks[j] === ranks[i] && !RE_SWAP.test(s.title) && !RE_OPTIONAL.test(s.title));
}

// What a stage is compared with: the main stage the character comes from, wherever it is in the list. -1 = nothing before it.
export function previousStageIndex(stages: readonly FollowStage[], idx: number, acts: ReadonlyMap<number, number>): number {
  const ranks = stages.map((_, i) => stageRank(stages, i, acts));
  const own = ranks[idx] ?? null;
  const isFirst = (stageStart(stages[idx], acts) ?? Infinity) <= 1;
  const usable = (i: number) => i !== idx && !stages[i].skipped && !isOptional(stages, i, ranks);
  if (own != null) {
    let best = -1;
    for (let i = 0; i < stages.length; i++) {
      const rank = ranks[i];
      if (rank == null || !usable(i) || rank > own || (rank === own && i > idx)) continue;
      if (best < 0 || rank >= (ranks[best] ?? -Infinity)) best = i;
    }
    if (best >= 0 || isFirst) return best;
  }
  for (let i = idx - 1; i >= 0; i--) if (usable(i)) return i;
  return -1;
}


// The furthest stage the character has reached; stages without a start or skipped are never picked on their own.
// "listed" = the creator's order, which says what the endgame stage comes after; on screen it may be behind a "Level 80+".
export function currentStageIndex(
  stages: readonly FollowStage[],
  progress: StageProgress | number | null,
  acts: ReadonlyMap<number, number>,
  listed: readonly FollowStage[] = stages,
): number {
  if (!stages.length) return -1;
  const at = furthestReached(listed, progressOf(progress), acts);
  if (at >= 0) return stages.indexOf(listed[at]);
  const first = stages.findIndex((s) => !s.skipped);
  return first >= 0 ? first : 0;
}

function furthestReached(stages: readonly FollowStage[], p: StageProgress, acts: ReadonlyMap<number, number>): number {
  let best = -1;
  let bestRank = -Infinity;
  for (let i = 0; i < stages.length; i++) {
    if (stages[i].skipped) continue;
    const rank = stageRank(stages, i, acts);
    if (rank == null || !reached(stages, i, p, acts)) continue;
    // Same start: the later one, unless it is an optional swap ("59+" stays before "59+ Swap (Optional)").
    if (rank > bestRank || (rank === bestRank && !RE_OPTIONAL.test(stages[i].title) && !RE_SWAP.test(stages[i].title))) {
      best = i;
      bestRank = rank;
    }
  }
  return best;
}

// The next stage that starts above the current level (for "next stage at level N").
export function nextStageStart(stages: readonly FollowStage[], level: number | null, acts: ReadonlyMap<number, number>): number | null {
  if (level == null) return null;
  let next: number | null = null;
  for (const s of stages) {
    if (s.skipped) continue;
    const start = stageStart(s, acts);
    if (start != null && start > level && (next == null || start < next)) next = start;
  }
  return next;
}

// Imported notes stop at this size (import-common.cjs, follow-store.cjs); the site readers end a cut text with "…".
const NOTES_LIMIT = 8000;
export function notesCut(notes: string): boolean {
  return notes.length >= NOTES_LIMIT || (notes.length > NOTES_LIMIT * 0.95 && notes.endsWith('…'));
}

// The stage's last level is one before the next start, as on the card and the notice; null = none, or a single level.
export function lastLevel(start: number, next: number | null): number | null {
  return next != null && next - 1 > start ? next - 1 : null;
}

// A level-up or an area that moves the character forward into another stage (only then the in-game notice shows).
export function enteredStage(
  stages: readonly FollowStage[],
  from: StageProgress | number | null,
  to: StageProgress | number,
  acts: ReadonlyMap<number, number>,
  listed: readonly FollowStage[] = stages,
): number | null {
  const a = progressOf(from);
  const b = progressOf(to);
  if (a.level == null || b.level == null || b.level < a.level) return null;
  const before = currentStageIndex(stages, a, acts, listed);
  const after = currentStageIndex(stages, b, acts, listed);
  const [was, now] = [before, after].map((i) => listed.indexOf(stages[i]));
  if (after === before || !reached(listed, now, b, acts)) return null;
  return (stageRank(listed, now, acts) ?? -Infinity) > (stageRank(listed, was, acts) ?? -Infinity) ? after : null;
}

export interface NoticeGroup {
  skill: string;
  // A skill the previous stage did not use: everything in it is new.
  isNew: boolean;
  supports: string[];
}

// Per skill: new skills, and supports that were not linked to that skill before. New skills first, then the ones gaining more.
// Groups turned off in PoB are alternatives: they never count as gems that come in or leave.
const usedGroups = (stage: FollowStage | null) => (stage?.groups ?? []).filter((g) => g.enabled !== false);

// Supports of each skill across all its groups (the same skill may sit in two groups).
function supportsBySkill(stage: FollowStage): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const g of usedGroups(stage)) {
    const sups = g.gems.filter((x) => x.support).map((x) => x.name);
    for (const s of g.gems.filter((x) => !x.support)) out.set(s.name, new Set([...(out.get(s.name) ?? []), ...sups]));
  }
  return out;
}

export function noticeGroups(prev: FollowStage | null, cur: FollowStage): NoticeGroup[] {
  if (!prev) return [];
  const before = supportsBySkill(prev);
  const out: NoticeGroup[] = [];
  for (const [skill, sups] of supportsBySkill(cur)) {
    const had = before.get(skill);
    const supports = had ? [...sups].filter((n) => !had.has(n)) : [...sups];
    if (!had || supports.length) out.push({ skill, isNew: !had, supports });
  }
  return out.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.supports.length - a.supports.length);
}

export interface StageDiff {
  addedGems: string[];
  removedGems: string[];
  addedNodes: number;
}

// What changed from the previous stage: gems that appear or leave, and passive points added.
export function diffStages(prev: FollowStage | null, cur: FollowStage): StageDiff {
  const names = (s: FollowStage | null) => new Set(usedGroups(s).flatMap((g) => g.gems.map((x) => x.name)));
  const a = names(prev);
  const b = names(cur);
  const prevNodes = new Set(prev?.tree?.nodes ?? []);
  return {
    addedGems: prev ? [...b].filter((n) => !a.has(n)) : [],
    removedGems: prev ? [...a].filter((n) => !b.has(n)) : [],
    addedNodes: prev?.tree && cur.tree ? cur.tree.nodes.filter((n) => !prevNodes.has(n)).length : 0,
  };
}
