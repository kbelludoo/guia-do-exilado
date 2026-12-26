// A skill takes up to five supports, so they stay in one row; bigger groups are split evenly.
const PER_ROW = 5;

export function chainRows<T>(gems: readonly T[]): T[][] {
  const size = Math.ceil(gems.length / Math.ceil(gems.length / PER_ROW)) || 1;
  return Array.from({ length: Math.ceil(gems.length / size) }, (_, i) => gems.slice(i * size, (i + 1) * size));
}

// Design px of gem-chain.component.scss, a little on the safe side.
const ROW_WIDTH = 360;
const HEAD_LETTER = 7.8;

export interface RowFit {
  letter: number;
  cellMin: number;
  cellPad: number;
  headMin: number;
}
export const TIGHT_FIT: RowFit = { letter: 6.4, cellMin: 50, cellPad: 4, headMin: 64 };
export const ROOMY_FIT: RowFit = { letter: 7.2, cellMin: 50, cellPad: 8, headMin: 84 };

const LONG_WORD = 9;
const SOFT_HYPHEN = '\u00ad';

// The browser already breaks a name after "-".
const piece = (name: string) => Math.max(...name.split(new RegExp(`[ \\-${SOFT_HYPHEN}]`)).map((w) => w.length));
const cellWidth = (name: string, fit: RowFit) => Math.max(fit.cellMin, piece(name) * fit.letter + fit.cellPad);

// Closest to the middle, between syllables when it can tell (o-m, n-t).
function hyphenate(word: string): string {
  const mid = word.length / 2;
  const cuts = Array.from({ length: word.length - 5 }, (_, i) => i + 3);
  const natural = cuts.filter((i) => /([aeiou]|[aeiou][^aeiou])$/i.test(word.slice(0, i)) && /^[^aeiou]/i.test(word.slice(i)) && (/[^aeiou]$/i.test(word.slice(0, i)) || /^.[aeiou]/i.test(word.slice(i))));
  const [cut] = [...(natural.length ? natural : cuts)].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
  return word.slice(0, cut) + SOFT_HYPHEN + word.slice(cut);
}

// In a row too wide for the card, the longest words may break with a hyphen, one by one until it fits.
export function hyphenateToFit(names: readonly string[], head = '', fit = TIGHT_FIT): string[] {
  const room = ROW_WIDTH - Math.max(fit.headMin, piece(head) * HEAD_LETTER);
  let out = [...names];
  while (out.reduce((sum, n) => sum + cellWidth(n, fit), 0) > room) {
    const top = Math.max(...out.map(piece));
    if (top <= LONG_WORD) break;
    const at = out.findIndex((n) => piece(n) === top);
    const next = out[at]
      .split(/([ -])/)
      .map((w) => (w.length === top && !w.includes(SOFT_HYPHEN) ? hyphenate(w) : w))
      .join('');
    if (next === out[at]) break;
    out = out.map((n, i) => (i === at ? next : n));
  }
  return out;
}
