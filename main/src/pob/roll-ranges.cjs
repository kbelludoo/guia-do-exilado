'use strict';
// Mod texts written with a range, "(65-74)% increased Spell Damage", with the rolled number in its place.
const RE_RANGE = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;

// valueOf(low, high, index) gives the rolled number; null keeps the range.
function fillRanges(line, valueOf) {
  let index = 0;
  return line
    .replace(RE_RANGE, (whole, low, high) => {
      const value = valueOf(low, high, index++);
      return value === null ? whole : String(value);
    })
    .replace(/\+-(?=\d)/g, '-');
}

const OPPOSITE = { increased: 'reduced', reduced: 'increased', more: 'less', less: 'more' };
const decimalsOf = (n) => (n.split('.')[1] || '').length;

function valueAt(low, high, share) {
  const scale = 10 ** Math.max(decimalsOf(low), decimalsOf(high));
  const exact = Number(low) + share * (Number(high) - Number(low));
  return Math.floor(exact * scale + 0.5) / scale;
}

// PoB keeps where in the range the roll is, from 0 to 1: one share for the whole line or one for each range.
function fillShares(line, shares) {
  if (!shares.length || shares.some((s) => !Number.isFinite(s))) return line;
  return fillRanges(line, (low, high, i) => valueAt(low, high, shares.length === 1 ? shares[0] : shares[i] ?? 0.5)).replace(
    /-(\d+(?:\.\d+)?%) (increased|reduced|more|less)\b/g,
    (_, value, word) => `${value} ${OPPOSITE[word]}`,
  );
}

module.exports = { fillRanges, fillShares };
