import type { Board, Cell, RoomId, StatId } from '../temple-types';

export interface AtlasRules {
  readonly cap: number;
  readonly fullAtlas: boolean;
  readonly retention: number;
  readonly smithies?: boolean;
  readonly snake?: boolean;
}
export interface Farm {
  readonly target: number;
  readonly crystals: number;
  readonly mapMinutes: number;
  readonly runMinutes: number;
  readonly history: readonly unknown[];
}
export interface EnginePlan {
  readonly board: Board;
  readonly cards: readonly (Cell & { readonly source?: number })[];
  readonly moves: readonly { readonly index: number; readonly i: number }[];
  readonly spend: readonly { readonly n: number; readonly i: number }[];
  readonly skipped: readonly number[];
  readonly reroll: boolean;
}
export const paths: readonly number[];
export const atziriDoor: number;
export const defaultFarm: Farm;
export function start(): Board;
export function tile(id: RoomId, t?: number, mask?: number): Cell;
export function atlasRules(options?: { atlasReady?: boolean; smithies?: boolean; rush?: boolean; snake?: boolean }): AtlasRules;
export function exposedRewards(board: Board): number[];
export function royalAtRisk(board: Board): boolean;
export function displayedTotals(board: Board, active: Set<number>, rules: AtlasRules): Partial<Record<StatId, number>>;
export function eligible(board: Board, i: number, card: Cell, near: readonly number[], active: Set<number>): boolean;
export function place(board: Board, i: number, card: Cell, cap?: number): Board;
export function adjustTiers(before: Board, layout: Board, cap?: number): Board;
export function solve(board: Board, hand: readonly Cell[], inventory: readonly string[], farm: Farm, rules: AtlasRules): EnginePlan;
