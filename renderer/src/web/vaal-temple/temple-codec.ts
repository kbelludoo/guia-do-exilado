import { ENTRANCE, HAND_MAX, MEDALLION_MAX, exitsFor, maxTier, medallionRooms, minTier, start, tile } from './temple-engine';
import { BUILD_ROOMS, EVOLVED_ROOMS, GOALS, SPECIAL_ROOMS, type Board, type Cell, type Goal, type InventoryItem, type RoomId } from './temple-types';

export interface Layout {
  readonly name: string;
  readonly goal: Goal;
  readonly tier4: boolean;
  readonly board: Board;
}

export const NAME_MAX = 40;
const APP = 'guia-do-exilado';
const KIND = 'vaal-temple';
// A full layout is under 3 KB; anything much bigger is not one.
const CODE_MAX = 20_000;

const ROOMS: ReadonlySet<string> = new Set([...BUILD_ROOMS, ...EVOLVED_ROOMS, ...SPECIAL_ROOMS]);
const isRoom = (id: string): id is RoomId => ROOMS.has(id);
const whole = (text: string | undefined, min: number, max: number): number | null => {
  const n = Number(text);
  return text !== undefined && /^\d{1,2}$/.test(text) && n >= min && n <= max ? n : null;
};

export function packBoard(b: Board): string[] {
  return b.flatMap((c, i) => (c ? [`${i}:${c.id}:${c.t}:${c.mask}:${c.upgraded ? 'u' : ''}${c.locked ? 'l' : ''}${c.converted ? 'c' : ''}`] : []));
}

function readCell(text: unknown): [number, Cell] | null {
  if (typeof text !== 'string') return null;
  const [at, id = '', tier, exits, flags = ''] = text.split(':');
  const i = whole(at, 0, 80);
  if (i === null || !isRoom(id)) return null;
  const t = whole(tier, minTier(id), maxTier(id));
  const mask = whole(exits, 1, 15);
  if (t === null || mask === null) return null;
  return [
    i,
    {
      ...tile(id, t, mask),
      ...(flags.includes('u') ? { upgraded: true } : {}),
      ...(flags.includes('l') ? { locked: true } : {}),
      ...(flags.includes('c') && id === 'path' ? { converted: true } : {}),
    },
  ];
}

// null when any cell is damaged: half a temple would mislead the player.
export function readBoard(cells: unknown): Board | null {
  if (!Array.isArray(cells) || cells.length > 81) return null;
  const board = start();
  const taken = new Set<number>();
  const single = new Set<RoomId>();
  for (const text of cells) {
    const cell = readCell(text);
    if (!cell) return null;
    const [i, c] = cell;
    if (taken.has(i) || (i === ENTRANCE && (c.id !== 'path' || !exitsFor(i).includes(c.mask)))) return null;
    if (c.id === 'architect' || c.id === 'access') {
      if (single.has(c.id)) return null;
      single.add(c.id);
    }
    taken.add(i);
    board[i] = c;
  }
  return board;
}

export const cleanName = (name: unknown): string => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');
export const readGoal = (goal: unknown): Goal => GOALS.find((g) => g === goal) ?? 'full';

export function toCode(l: Layout): string {
  return JSON.stringify({ app: APP, kind: KIND, v: 1, name: l.name, goal: l.goal, tier4: l.tier4, cells: packBoard(l.board) });
}

export function fromCode(text: string): Layout | null {
  if (text.length > CODE_MAX) return null;
  try {
    const o = JSON.parse(text.trim()) as Record<string, unknown> | null;
    if (o?.['app'] !== APP || o['kind'] !== KIND) return null;
    const board = readBoard(o['cells']);
    return board && { name: cleanName(o['name']), goal: readGoal(o['goal']), tier4: o['tier4'] !== false, board };
  } catch {
    return null;
  }
}

export const packCard = (c: Cell): string => (c.id === 'path' ? `path:${c.mask}` : c.id);

export function readHand(list: unknown): Cell[] {
  if (!Array.isArray(list)) return [];
  return list.slice(0, HAND_MAX).flatMap((text) => {
    const [id = '', exits] = String(text).split(':');
    if (!isRoom(id)) return [];
    return [tile(id, 1, id === 'path' ? (whole(exits, 1, 15) ?? 15) : 15)];
  });
}

export function readInventory(list: unknown): InventoryItem[] {
  if (!Array.isArray(list)) return [];
  const valid = new Set<unknown>(['lock', 'upgrade', 'reroll', ...medallionRooms.map((r) => `add:${r}`)]);
  return (list as unknown[]).filter((x): x is InventoryItem => valid.has(x)).slice(0, MEDALLION_MAX);
}
