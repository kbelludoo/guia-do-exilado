'use strict';
// What the main window sends to the Alt+B card and the stage notice, checked before it reaches them (no Electron here).

// The PoB import caps its stages at this too (pob-follow.cjs), so every imported build fits on the card.
const MAX_STAGES = 200;
const MAX_TEXT = 200;
const MAX_LIST = 30;

// String() throws on an object whose toString is not a function.
const cleanText = (v) => {
  try {
    return String(v ?? '').slice(0, MAX_TEXT);
  } catch {
    return '';
  }
};
const cleanList = (v) => (Array.isArray(v) ? v.slice(0, MAX_LIST).map(cleanText) : []);
// Only numbers and non-empty strings: Number(null), Number('') and Number([]) are all 0.
const intOr = (v, fallback) =>
  (typeof v !== 'number' && (typeof v !== 'string' || v.trim() === '')) || !Number.isFinite(Number(v)) ? fallback : Math.round(Number(v));

function cleanFollowNotice(n) {
  if (!n || typeof n !== 'object') return null;
  const level = intOr(n.level, null);
  if (level == null) return null;
  return {
    buildName: cleanText(n.buildName),
    stageTitle: cleanText(n.stageTitle),
    level,
    addedGems: cleanList(n.addedGems),
    removedGems: cleanList(n.removedGems),
    addedNodes: Math.max(0, intOr(n.addedNodes, 0)),
    iconGem: cleanText(n.iconGem),
    fromLevel: intOr(n.fromLevel, level),
    toLevel: intOr(n.toLevel, null),
    groups: (Array.isArray(n.groups) ? n.groups.slice(0, MAX_LIST) : [])
      .filter((g) => g && typeof g === 'object')
      .map((g) => ({ skill: cleanText(g.skill), isNew: g.isNew === true, supports: cleanList(g.supports) })),
  };
}

function validCardState(state) {
  if (!state || typeof state !== 'object') return false;
  if (state.build !== null && (typeof state.build !== 'object' || !Array.isArray(state.build.stages) || state.build.stages.length > MAX_STAGES)) return false;
  return [state.starts, state.bases].every((list) => Array.isArray(list) && list.length <= MAX_STAGES);
}

Object.assign(exports, { cleanFollowNotice, validCardState, MAX_STAGES });
