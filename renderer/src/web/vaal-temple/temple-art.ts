import type { MedallionId, RoomId } from './temple-types';

const FILES: Readonly<Partial<Record<RoomId, string>>> = {
  garrison: 'IconGarrison', commander: 'IconCommander', armoury: 'IconArmoury', smithy: 'IconSmithy', golem: 'IconGolemWorks', generator: 'IconGenerator',
  alchemy: 'IconAlchemyLab', thaumaturge: 'IconThaumaturge', corruption: 'IconCorruption', sacrifice: 'IconSacrificialChamber', spymaster: 'IconViperSpymaster',
  synth: 'IconSynthflesh', surgeon: 'IconFleshSurgeon', vault: 'IconVault', legion: 'IconViperLegionBarracks', transcendent: 'IconTranscendentBarracks',
  architect: 'IconArchitect', access: 'IconAccessChamber', reward: 'IconRewardCurrency', gems: 'IconRewardGem', augments: 'IconRewardSocketable', tablets: 'IconRewardTablet',
  uniques: 'IconRewardUnique', extraction: 'IconRewardExtract', Water: 'IconBiomeWater', Mountain: 'IconBiomeMountain', Grass: 'IconBiomeGrass', Forest: 'IconBiomeForest',
  Swamp: 'IconBiomeSwamp', Desert: 'IconBiomeDesert',
};
const url = (file: string): string => `art/temple/${file}.webp`;

export const roomArt = (id: RoomId): string => (FILES[id] ? url(FILES[id]) : '');
// The drawing is not in the middle of these files; share of the image width that centres it.
const OFF_CENTRE: Readonly<Partial<Record<RoomId, readonly [number, number]>>> = { armoury: [-0.042, 0.017], smithy: [-0.034, 0.042], synth: [-0.034, 0] };
export const artShift = (id: RoomId): readonly [number, number] => OFF_CENTRE[id] ?? [0, 0];
export const ATZIRI_ART = url('IconAtziri');
export const MEDALLIONS: Readonly<Record<MedallionId, { readonly name: string; readonly art: string }>> = {
  lock: { name: 'Juatalotli', art: url('MedallionPreventDeletionOfRoom') },
  upgrade: { name: 'Quipolatl', art: url('MedallionLevelUpRoom') },
  reroll: { name: 'Puhuarte', art: url('MedallionRerollRemainingRewardRoom') },
  add: { name: 'Uromoti', art: url('MedallionBonusRoom') },
};
export const GOAL_ART = { rush: ATZIRI_ART, full: roomArt('vault'), smith: roomArt('smithy') } as const;

// Offset of each Path exit inside a tile, in half-tile units.
export const EXIT_SIDES = [
  [1, 0.5, -0.5],
  [2, 0.5, 0.5],
  [4, -0.5, 0.5],
  [8, -0.5, -0.5],
] as const;
