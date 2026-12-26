// Class and ascendancy art (builds/<name>.webp).

// Height of the face in each art, in %: thin strips and medals have to show it.
const FACE_Y: Readonly<Record<string, number>> = {
  'abyssal-lich': 32,
  'acolyte-of-chayula': 42,
  amazon: 36,
  assassin: 32,
  'blood-mage': 33,
  chronomancer: 28,
  deadeye: 31,
  'disciple-of-varashta': 54,
  druid: 26,
  duelist: 24,
  'gemling-legionnaire': 23,
  huntress: 28,
  infernalist: 26,
  infiltrator: 27,
  invoker: 26,
  knight: 26,
  lich: 32,
  'martial-artist': 35,
  'master-at-arms': 23,
  mercenary: 26,
  monk: 36,
  oracle: 38,
  pathfinder: 42,
  ranger: 34,
  ritualist: 30,
  shadow: 37,
  shaman: 28,
  'smith-of-kitava': 23,
  sorceress: 28,
  'spirit-walker': 41,
  stormweaver: 35,
  tactician: 23,
  titan: 30,
  warbringer: 26,
  warrior: 23,
  witch: 30,
  witchhunter: 31,
};

export interface ClassArt {
  src: string;
  faceY: number;
}

const slug = (name: string): string => name.trim().toLowerCase().replace(/['’]/g, '').replace(/\s+/g, '-');

// English names, as PoB2 writes them. The class stands in while there is no ascendancy.
export function classArt(className: string, ascendancy: string): ClassArt | null {
  const key = [ascendancy, className].map(slug).find((k) => Object.hasOwn(FACE_Y, k));
  return key ? { src: `builds/${key}.webp`, faceY: FACE_Y[key] } : null;
}
