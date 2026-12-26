// Decides whose level-up the app follows when no character is set. Pure: tested by `npm run test:character`.
// A session goes from one login line (or the app opening) to the next: only one character is played in it, so every
// other name that levels up is somebody else in the party (61 of 61 characters in a real Client.txt had a login first).

// A party member often levels first: a name the app does not know needs two level-ups in a row.
const TIMES_TO_SWITCH = 2;
export const NEW_LEVEL = 2;

export interface PickState {
  // Character shown now ('' = none yet).
  current: string;
  // Current came from the saved level, not from this log.
  seeded: boolean;
  // A character name is set in the settings (the log reader already drops the others).
  configured: boolean;
  // The current one already leveled in this session.
  leveled: boolean;
  // Chosen by hand in this session, and no other took its place since.
  picked: boolean;
  // Level-ups in a row of this event's character in this session, this one included.
  times: number;
  // How well the app knows each one from earlier sessions (0 = never seen).
  rank: number;
  currentRank: number;
  // Nobody of this level would be where the player is.
  outOfPlace: boolean;
}

export interface LevelSeen {
  character: string;
  level: number;
  initial?: boolean;
}

// Too far from the area's level to gain experience there.
const LEVEL_GAP = 25;

export function outOfPlace(level: number, areaId: string | null, areaLevel: number | null): boolean {
  if (!areaId) return false;
  if (level <= NEW_LEVEL) return !/^g1_/.test(areaId);
  return areaLevel != null && !/hideout/i.test(areaId) && Math.abs(areaLevel - level) > LEVEL_GAP;
}

export function acceptLevel(s: PickState, ev: LevelSeen): boolean {
  if (s.configured || ev.character === s.current) return true;
  if (!s.current) return !s.outOfPlace;
  // The history read when the app opens may end with a party member's level-up.
  if (ev.initial) return s.rank > 0 || !s.currentRank;
  if (s.seeded && !s.currentRank) return true;
  if (!s.rank && s.outOfPlace) return false;
  // A wrong switch heals by itself: the one known for longer takes its place back.
  if (s.leveled) return !s.picked && s.rank > s.currentRank;
  if (!s.picked && (s.rank > 0 || ev.level <= NEW_LEVEL)) return true;
  return s.times >= TIMES_TO_SWITCH;
}
