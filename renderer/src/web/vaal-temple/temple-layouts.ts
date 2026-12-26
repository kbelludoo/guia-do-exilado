import { tile } from './engine/engine.mjs';
import type { Goal, RoomId, Step } from './temple-types';

// In the order the game accepts them (scripts/test-temple.mjs replays every step).
const PLANS: Readonly<Record<Goal, string>> = {
  rush:
    'F2:architect E8:path E7:path E6:path E5:path E4:path E3:path E2:path E1:path D2:access',
  full:
    'E4:architect E8:vault F9:garrison F8:spymaster F7:garrison F6:armoury F5:garrison G5:commander G4:garrison G3:armoury G2:garrison H2:commander ' +
    'H1:garrison I1:armoury I2:alchemy I3:thaumaturge H3:corruption H4:sacrifice H5:corruption G8:garrison H6:thaumaturge H8:armoury I6:alchemy H7:garrison ' +
    'D9:golem D8:smithy D7:golem G7:commander I7:thaumaturge I8:corruption H9:garrison G9:commander C8:golem E6:garrison D6:commander D5:garrison ' +
    'C5:armoury C6:alchemy B6:thaumaturge B7:corruption A6:alchemy A5:thaumaturge A4:alchemy B4:thaumaturge B3:alchemy B2:thaumaturge C2:corruption ' +
    'B1:alchemy F3:garrison E3:commander E2:garrison D3:garrison E1:armoury D1:garrison C4:corruption A1:thaumaturge C1:commander I4:alchemy C3:synth ' +
    'E7:commander F1:alchemy G1:thaumaturge B5:garrison A7:armoury A8:smithy B8:golem A9:golem F2:thaumaturge G6:smithy',
  smith:
    'E8:path D9:smithy F8:path F9:smithy D8:path C9:golem G9:golem E7:path F7:smithy D7:smithy B9:smithy H9:smithy G8:path C8:path E6:path E5:path H8:path ' +
    'B8:path F6:golem G7:generator B7:path H7:path E4:path D6:golem F5:golem C7:generator A8:smithy A9:golem H6:path B6:path C6:smithy I8:smithy I9:golem ' +
    'D5:smithy I7:smithy F4:smithy G6:smithy G5:smithy D4:smithy E3:path E2:path B5:path A7:smithy C5:smithy I6:golem C4:golem D3:generator H5:path ' +
    'A6:golem H4:path G4:smithy E1:smithy F3:smithy F2:smithy I5:smithy D2:smithy B4:path G3:golem A5:smithy F1:golem C3:smithy B3:path G2:smithy ' +
    'I4:generator G1:smithy H3:path B2:path C2:smithy D1:golem A4:generator A3:generator C1:golem I3:sacrifice H2:path H1:smithy I1:golem I2:smithy ' +
    'A2:smithy B1:smithy A1:golem',
};

const cellIndex = (at: string): number => 'ABCDEFGHI'.indexOf(at[0]) + 9 * (Number(at[1]) - 1);

const stepsOf = (goal: Goal): Step[] =>
  PLANS[goal].split(' ').map((s) => {
    const [at, id] = s.split(':');
    return { i: cellIndex(at), card: tile(id as RoomId) };
  });

export const READY_LAYOUTS: Readonly<Record<Goal, readonly Step[]>> = { rush: stepsOf('rush'), full: stepsOf('full'), smith: stepsOf('smith') };
