import type { PriceText } from './stash-layout';

const NINJA = 'icons/ninja/';

export const UNIT_ICON: Record<PriceText['unit'], string> = {
  div: NINJA + 'currency-divine.png',
  ex: NINJA + 'currency-exalted.png',
  c: NINJA + 'currency-chaos.png',
};

// One item of each special tab, keyed like stash-tabs.json.
export const TAB_ICON: Record<string, string> = {
  currency1: NINJA + 'currency-divine.png',
  fragments: NINJA + 'fragments-faded-crisis-fragment.png',
  essences: NINJA + 'essences-greater-essence-of-the-body.png',
  runes1: NINJA + 'runes-desert-rune.png',
  runes2: NINJA + 'runes-ancient-rune-of-the-titan.png',
  soulcores: NINJA + 'soulcores-soul-core-of-tacati.png',
  idols: NINJA + 'idols-idol-of-yeena.png',
  delirium: NINJA + 'delirium-diluted-liquid-greed.png',
  ritual: NINJA + 'ritual-omen-of-light.png',
  breach: NINJA + 'breach-breachstone.png',
  expedition: NINJA + 'expedition-expedition-logbook.png',
  abyss: NINJA + 'abyss-preserved-jawbone.png',
};
