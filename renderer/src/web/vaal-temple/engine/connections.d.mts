import type { Board, Cell, RoomId } from '../temple-types';

export const adj: readonly (readonly number[])[];
export const pairedRoom: Readonly<Partial<Record<RoomId, RoomId>>>;
export function coord(i: number): string;
export function direction(i: number, j: number): number;
export function canExtendFrom(c: Cell): boolean;
export function pathAnchor(c: Cell): boolean;
export function connects(a: Cell | null, b: Cell | null, i: number, j: number): boolean;
export function linked(b: Board, i: number): number[];
export function reachable(b: Board, from?: number): Set<number>;
export function needsConnection(c: Cell | null): boolean;
