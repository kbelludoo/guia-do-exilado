import type { RoomId, StatId } from '../temple-types';

export interface RoomInfo {
  readonly max: number;
  readonly tiers: readonly Partial<Record<StatId, number>>[];
  readonly links: readonly RoomId[];
  readonly upgrades: readonly RoomId[];
}
export const rooms: Readonly<Record<RoomId, RoomInfo>>;
export const restricted: readonly RoomId[];
export const offered: readonly RoomId[];
export const medallionRooms: readonly RoomId[];
