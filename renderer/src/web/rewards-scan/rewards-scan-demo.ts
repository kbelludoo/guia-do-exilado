// Browser preview data: #/rewards?demo=1 (Well of Souls), ?demo=ritual, ?demo=remnant, ?demo=progress, ?demo=items and ?demo=fail.
import type { RewardsScanPayload } from '../../../../ipc/types';
import type { PriceLine } from './rewards-logic';

// Sample prices in Divine Orbs; 400 Exalted Orbs per Divine Orb.
export const DEMO_EX_PER_DIV = 400;
export const DEMO_PRICES: PriceLine[] = [
  { name: 'Divine Orb', div: 1, image: '' },
  { name: 'Chaos Orb', div: 0.012, image: '' },
  { name: 'Orb of Annulment', div: 0.008, image: '' },
  { name: 'Omen of Light', div: 0.16, image: '' },
  { name: "Artificer's Orb", div: 0.0012, image: '' },
  { name: 'Exalted Orb', div: 0.0025, image: '' },
  { name: "Arcanist's Etcher", div: 0.0004, image: '' },
];

const W = 1920;
const H = 1080;

const EMPTY = { error: '', imgW: W, imgH: H, lines: [], items: [] };

export function demoRewardsPayload(demo: string): RewardsScanPayload {
  if (demo === 'progress' || demo === 'items') return { ...EMPTY, at: Date.now(), kind: 'progress', step: demo === 'items' ? 'items' : 'read' };
  if (demo === 'fail') return { ...EMPTY, at: Date.now(), kind: 'none' };
  if (demo === 'remnant') {
    const texts = ["6x Arcanist's Etcher", 'Ix Divine Orb', '3x Exalted Orb', '2x Chaos Orb', 'Skill Level 20: Conductive Runes'];
    return { ...EMPTY, at: Date.now(), kind: 'remnant', lines: texts.map((t, i) => ({ t, x: 330, y: 160 + i * 48, w: 190, h: 20 })) };
  }
  if (demo === 'ritual') {
    const cell = 52.7;
    const at = (col: number, row: number) => ({ x: 308 + col * cell, y: 267 + row * cell, size: cell });
    return {
      at: Date.now(),
      kind: 'ritual',
      error: '',
      imgW: W,
      imgH: H,
      lines: [],
      grid: { x: 308, y: 267, cell, cols: 12, rows: 10 },
      items: [
        { name: 'divine orb', cat: 'currency', score: 0.95, ...at(1, 0) },
        { name: 'chaos orb', cat: 'currency', score: 0.93, ...at(2, 0) },
        { name: 'orb of annulment', cat: 'currency', score: 0.9, ...at(5, 1) },
        { name: 'omen of light', cat: 'ritual', score: 0.88, ...at(0, 0) },
        { name: "artificer's orb", cat: 'currency', score: 0.91, ...at(6, 1) },
      ],
    };
  }
  return {
    at: Date.now(),
    kind: 'well',
    error: '',
    imgW: W,
    imgH: H,
    lines: [
      { t: '+58 TO MAXIMUM ENERGY SHIELD', x: 492, y: 524, w: 271, h: 15 },
      { t: '1796 INCREASED RARITY OF ITEMS FOUND', x: 466, y: 605, w: 325, h: 15 },
      { t: '37% INCREASED ENERGY SHIELD', x: 501, y: 675, w: 253, h: 15 },
      { t: '+28 TO MAXIMUM MANA', x: 528, y: 697, w: 199, h: 14 },
      { t: 'CONFIRM', x: 588, y: 756, w: 79, h: 11 },
    ],
    header: { t: 'THE WELL OF SOULS', x: 554, y: 215, w: 146, h: 16 },
    items: [],
  };
}
