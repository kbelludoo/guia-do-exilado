import { adj, canExtendFrom, connects, coord, direction, linked, needsConnection, pairedRoom, pathAnchor, reachable } from './engine/connections.mjs';
import { adjustTiers, atlasRules, atziriDoor, defaultFarm, displayedTotals, eligible, exposedRewards, paths, place, royalAtRisk, solve, start, tile, type AtlasRules, type EnginePlan } from './engine/engine.mjs';
import { bossRoute, rushPlan } from './engine/rush.mjs';
import { medallionRooms, restricted, rooms } from './engine/rooms.mjs';
import { BUILD_ROOMS, EVOLVED_ROOMS, type Block, type Board, type Cell, type Goal, type GoalCheck, type InventoryItem, type RoomId, type StatId, type Step } from './temple-types';

export { adj, connects, coord, medallionRooms, needsConnection, paths, reachable, start, tile };
export const ENTRANCE = 76;
export const DOOR = atziriDoor;
export const ALL_EXITS = 15;
const ENTRANCE_EXIT = 4;
const FULL_TARGET = 50;
export const HAND_MAX = 12;
export const MEDALLION_MAX = 6;

const isSpecial = (id: RoomId): boolean => id === 'architect' || restricted.includes(id);
const isBonusRoom = (id: RoomId): boolean => id !== 'path' && !isSpecial(id);
export const maxTier = (id: RoomId): number => rooms[id].max;
export const minTier = (id: RoomId): number => (id === 'legion' || id === 'transcendent' ? 2 : 1);
export const tierBonuses = (id: RoomId) => rooms[id].tiers;
export const capOf = (tier4: boolean): number => (tier4 ? 4 : 3);

const TABLE_ROOMS: readonly RoomId[] = [...BUILD_ROOMS.slice(1), ...EVOLVED_ROOMS];
const POWERED: readonly RoomId[] = ['smithy', 'golem', 'synth', 'transcendent'];
export const partners = (id: RoomId): RoomId[] => TABLE_ROOMS.filter((o) => rooms[id].links.includes(o) || rooms[o].links.includes(id));
export const raisers = (id: RoomId): RoomId[] => [...rooms[id].upgrades, ...(POWERED.includes(id) ? (['generator'] as RoomId[]) : [])];

const has = (b: Board, i: number, id: RoomId): boolean => adj[i].some((j) => b[j]?.id === id);
const LIMITS: Partial<Record<RoomId, RoomId>> = { smithy: 'golem', golem: 'smithy', garrison: 'armoury', armoury: 'garrison' };

function repeats(b: Board, from: number, id: RoomId): boolean {
  const source = b[from]?.id;
  return !!source && LIMITS[id] === source && adj[from].some((m) => b[m]?.id === id && adj[m].some((e) => e !== from && b[e]?.id === source));
}

export function blockReason(b: Board, i: number, id: RoomId, mask: number, rules = true): Block | null {
  if (b[i]) return { code: 'taken' };
  if (id === 'architect' || id === 'access') return b.some((c) => c?.id === id) ? { code: 'single', a: id } : null;
  if (!rules || isSpecial(id)) return null;
  const on = reachable(b);
  const near = adj[i].filter((j) => on.has(j));
  const card = tile(id, 1, mask);
  if (eligible(b, i, card, near, on)) return null;
  // The engine only answers yes or no: from here on, the most useful reason for the player.
  if (id === 'sacrifice' && b.some((c) => c?.id === id)) return { code: 'oneSacrifice' };
  if (!near.length) return { code: 'notTouching' };
  if (id === 'path') return { code: near.some((j) => pathAnchor(b[j]!)) ? 'pathExits' : 'pathOnly' };
  if (id === 'generator') return { code: 'generatorPath' };
  if (id === 'garrison' && has(b, i, 'spymaster') && (has(b, i, 'synth') || has(b, i, 'commander'))) return { code: 'garrisonMix' };
  if (id === 'synth' && adj[i].some((j) => b[j]?.id === 'legion' && has(b, j, 'spymaster'))) return { code: 'legionSynth' };
  const pair = pairedRoom[id];
  if (pair && (adj[i].filter((j) => b[j]?.id === pair).length > 1 || adj[i].some((j) => b[j]?.id === pair && has(b, j, id)))) return { code: 'pair', a: pair, b: id };
  const linking = near.filter((j) => canExtendFrom(b[j]!) && connects(card, b[j], i, j));
  if (linking.some((j) => repeats(b, j, id))) return { code: 'repeat', a: LIMITS[id], b: id };
  if (id === 'spymaster' && linking.length) return { code: has(b, i, 'garrison') && linking.some((j) => b[j]!.id !== 'legion') ? 'legionCommander' : 'spyLegion' };
  if (!linking.length) return { code: 'noLink', a: id, list: [...new Set(near.map((j) => b[j]!.id))] };
  return { code: 'wouldCut' };
}

const withCell = (b: Board, i: number, c: Cell | null): Board => b.map((old, j) => (j === i ? c : old));

export function putRoom(b: Board, i: number, card: Cell, cap: number): Board {
  if (isSpecial(card.id)) return withCell(b, i, card);
  return place(b, i, card, cap);
}

export const canRaise = (c: Cell, cap: number): boolean => !c.upgraded && c.t < Math.min(cap, maxTier(c.id));

export function raiseRoom(b: Board, i: number, cap: number): Board {
  const c = b[i];
  if (!c || !canRaise(c, cap)) return b;
  return adjustTiers(b, withCell(b, i, { ...c, t: c.t + 1, upgraded: true }), cap);
}

export function setTier(b: Board, i: number, t: number, cap: number): Board {
  const c = b[i];
  if (!c || t < minTier(c.id) || t > Math.min(cap, maxTier(c.id))) return b;
  const { upgraded, ...plain } = c;
  return adjustTiers(b, withCell(b, i, { ...plain, t }), cap);
}

export const exitsFor = (i: number | null): readonly number[] => (i === ENTRANCE ? paths.filter((m) => m & ENTRANCE_EXIT) : paths);

export function setExits(b: Board, i: number, mask: number, cap: number): Board {
  const c = b[i];
  if (c?.id !== 'path' || !exitsFor(i).includes(mask)) return b;
  return adjustTiers(b, withCell(b, i, { ...c, mask }), cap);
}

export function removeRoom(b: Board, i: number, cap: number): Board {
  if (i === ENTRANCE || !b[i]) return b;
  return adjustTiers(b, withCell(b, i, null), cap);
}

export function dropTierFour(b: Board): Board {
  return b.map((c) => {
    if (!c || c.t < 4) return c;
    const { upgraded, ...plain } = c;
    return { ...plain, t: 3 };
  });
}

export function boardAt(steps: readonly Step[], n: number, cap = 4): Board {
  return steps.slice(0, n).reduce((b, s) => putRoom(b, s.i, s.card, cap), start());
}

// The "Tier IV" switch stands for the whole temple atlas tree, which also raises every bonus.
const rulesOf = (goal: Goal, tier4: boolean): AtlasRules => atlasRules({ atlasReady: tier4, smithies: goal === 'smith', rush: goal === 'rush', snake: goal === 'full' });

export const totalsOf = (b: Board, tier4: boolean): Partial<Record<StatId, number>> => displayedTotals(b, reachable(b), atlasRules({ atlasReady: tier4 }));

export const countRooms = (b: Board): number => [...reachable(b)].filter((i) => isBonusRoom(b[i]!.id)).length;

// 1 to 3 per tile, biggest snake first; 0 = empty, the entrance or not linked. Each snake leaves by its own side of the entrance.
export function snakesOf(b: Board): number[] {
  const seen = new Set([ENTRANCE]);
  const groups: number[][] = [];
  for (const first of linked(b, ENTRANCE)) {
    if (seen.has(first)) continue;
    seen.add(first);
    const group = [first];
    for (const i of group) {
      for (const j of linked(b, i)) {
        if (seen.has(j)) continue;
        seen.add(j);
        group.push(j);
      }
    }
    groups.push(group);
  }
  const of = b.map(() => 0);
  groups.sort((x, y) => y.length - x.length).forEach((g, n) => g.forEach((i) => (of[i] = n + 1)));
  return of;
}

export function goalChecks(b: Board, goal: Goal): GoalCheck[] {
  const on = reachable(b);
  const linkedRoom = (id: RoomId) => on.has(b.findIndex((c) => c?.id === id));
  const count = (id: RoomId, t = 0) => [...on].filter((i) => b[i]!.id === id && b[i]!.t >= t).length;
  const checks: GoalCheck[] = [];
  if (goal === 'rush') {
    checks.push({ key: 'architect', ok: linkedRoom('architect') }, { key: 'access', ok: linkedRoom('access') }, { key: 'door', ok: on.has(DOOR) });
  } else if (goal === 'smith') {
    checks.push({ key: 'smithies', ok: count('smithy') > 0, n: count('smithy') }, { key: 'smithies3', ok: count('smithy', 3) > 0, n: count('smithy', 3) }, { key: 'generators', ok: count('generator') > 0, n: count('generator') });
  } else {
    checks.push({ key: 'rooms', ok: countRooms(b) >= FULL_TARGET, n: countRooms(b) }, { key: 'architect', ok: linkedRoom('architect') });
  }
  const off = b.filter((c, i) => needsConnection(c) && !on.has(i)).length;
  if (off) checks.push({ key: 'off', ok: false, bad: true, n: off });
  if (royalAtRisk(b)) checks.push({ key: 'royal', ok: false, bad: true });
  return checks;
}

export const routeTiles = (b: Board): ReadonlySet<number> => new Set(bossRoute(b).tiles);

export function planTurn(board: Board, hand: readonly Cell[], inventory: readonly InventoryItem[], goal: Goal, tier4: boolean): EnginePlan {
  const rules = rulesOf(goal, tier4);
  if (goal === 'rush' || royalAtRisk(board)) return rushPlan(board, hand, inventory, rules.cap, rules);
  return solve(board, hand, inventory, defaultFarm, rules);
}

export function spentInventory(inventory: readonly InventoryItem[], plan: EnginePlan): InventoryItem[] {
  const spent = new Set(plan.spend.map((s) => s.n));
  if (plan.reroll) spent.add(inventory.indexOf('reroll'));
  return inventory.filter((_, n) => !spent.has(n));
}

// Rooms the game always takes after the run: special rooms you could reach.
export const certainLosses = (b: Board): number[] => exposedRewards(b);

export function afterRun(b: Board, lost: ReadonlySet<number>, cap: number): Board {
  const losses = [...lost].filter((i) => i !== ENTRANCE && b[i]);
  const next: Board = b.map((c) => (c?.locked ? { ...c, locked: false } : c));
  const survivors = [...reachable(b)].filter((i) => !losses.includes(i));
  const holding: number[] = [];
  for (const i of losses) {
    const room = next[i];
    next[i] = null;
    if (b[i]!.id === 'architect') continue;
    const on = reachable(next);
    if (survivors.every((j) => on.has(j))) continue;
    next[i] = room;
    holding.push(i);
  }
  // A lost room that held others together stays as a plain Path.
  for (const i of holding) next[i] = { ...tile('path', 1, linked(next, i).reduce((m, j) => m | direction(i, j), 0)), converted: true };
  return adjustTiers(b, next, cap);
}
