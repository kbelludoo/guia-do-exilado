import type { AtlasRules, EnginePlan } from './engine.mjs';
import type { Board, Cell } from '../temple-types';

export function bossRoute(board: Board): { readonly tiles: readonly number[]; readonly ready: boolean };
export function rushPlan(board: Board, hand: readonly Cell[], inventory: readonly string[], cap: number, rules: AtlasRules): EnginePlan;
