// The price note of an item for sale ("Note: ~b/o 10 divine") is searched like any other line, so no token may hit it.
const CURRENCIES = [
  'divine', 'exalted', 'chaos', 'regal', 'annul', 'vaal', 'alch', 'chance', 'aug', 'transmute', 'mirror', 'gcp',
  'wisdom', 'artificers', 'whetstone', 'scrap', 'etcher', 'bauble', 'fracturing-orb', 'hinekoras-lock',
  'greater-exalted-orb', 'perfect-exalted-orb', 'greater-chaos-orb', 'perfect-chaos-orb', 'greater-regal-orb', 'perfect-regal-orb',
  'greater-orb-of-augmentation', 'perfect-orb-of-augmentation', 'greater-orb-of-transmutation', 'perfect-orb-of-transmutation',
  'lesser-jewellers-orb', 'greater-jewellers-orb', 'perfect-jewellers-orb',
];
const notes = (label: string): string[] => ['~b/o', '~price'].flatMap((kind) => CURRENCIES.map((c) => `${label}: ${kind} # ${c}`));

/** "#" marks the number, as in the modifier lines. */
export const PRICE_NOTES = { en: notes('note'), pt: notes('nota') };
