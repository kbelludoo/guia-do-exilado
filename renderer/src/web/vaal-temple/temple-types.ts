export const BUILD_ROOMS = ['path', 'garrison', 'commander', 'armoury', 'smithy', 'golem', 'generator', 'alchemy', 'thaumaturge', 'corruption', 'sacrifice', 'spymaster', 'synth', 'surgeon', 'vault'] as const;
// Come from a Garrison beside a Spymaster or a Synthflesh Lab.
export const EVOLVED_ROOMS = ['legion', 'transcendent'] as const;
export const SPECIAL_ROOMS = ['architect', 'access', 'reward', 'gems', 'augments', 'tablets', 'uniques', 'extraction', 'Water', 'Mountain', 'Grass', 'Forest', 'Swamp', 'Desert'] as const;

export type RoomId = (typeof BUILD_ROOMS)[number] | (typeof EVOLVED_ROOMS)[number] | (typeof SPECIAL_ROOMS)[number];

export type StatId =
  | 'packs' | 'rare' | 'magic' | 'rareEffect' | 'rarity' | 'rareMods' | 'normalEffect' | 'uniqueEffect' | 'humanoidEffect'
  | 'constructEffect' | 'chestRarity' | 'rareChests' | 'gold' | 'experience' | 'spyEffect' | 'golemEffect' | 'thaumEffect';

export interface Cell {
  readonly id: RoomId;
  readonly t: number;
  // Exits of a Path: 1 NE, 2 SE, 4 SW, 8 NW.
  readonly mask: number;
  readonly locked?: boolean;
  readonly upgraded?: boolean;
  // A room the game turned into a Path: links rooms, but no Path can start from it.
  readonly converted?: boolean;
}
export type Board = (Cell | null)[];

export type Goal = 'rush' | 'full' | 'smith';
export const GOALS: readonly Goal[] = ['rush', 'full', 'smith'];

export type MedallionId = 'lock' | 'upgrade' | 'reroll' | 'add';
// 'add:<room>' for the medallion that gives a room.
export type InventoryItem = 'lock' | 'upgrade' | 'reroll' | `add:${RoomId}`;

export interface Step {
  readonly i: number;
  readonly card: Cell;
}

export type BlockCode =
  | 'taken' | 'single' | 'oneSacrifice' | 'notTouching' | 'pathExits' | 'pathOnly' | 'generatorPath' | 'pair'
  | 'legionCommander' | 'garrisonMix' | 'legionSynth' | 'spyLegion' | 'repeat' | 'noLink' | 'wouldCut';
export interface Block {
  readonly code: BlockCode;
  readonly a?: RoomId;
  readonly b?: RoomId;
  readonly list?: readonly RoomId[];
}

export interface GoalCheck {
  readonly key: string;
  readonly ok: boolean;
  readonly bad?: boolean;
  readonly n?: number;
}
