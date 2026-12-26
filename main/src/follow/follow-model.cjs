'use strict';
// Followed build, the same shape for every source (PoB, Mobalytics, Maxroll, poe.ninja). Pure: no Electron or file access.

const FOLLOW_FORMAT = 1;
const MAX_LEVEL = 100;

function fold(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function validLevel(n) {
  return Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL ? n : null;
}

// Mobalytics adds "{3}" ordering marks to titles ("Act 1 {1}").
function cleanTitle(title) {
  return String(title || '')
    .replace(/\{[^{}]*\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const RE_ACT = /\b(?:acts?|atos?)\s*(\d)\b/;
// The app counts the interludes as act 5.
const RE_INTERLUDE = /\binterl(?:ude|udio)s?\b/;
const INTERLUDE_ACT = 5;
const RE_RANGE = /(?:^|[^\d])(\d{1,3})\s*(?:-|–|ao|a|to)\s*(\d{1,3})(?!\d)/;
const RE_UP_TO = /\b(?:ate|up to|until|till)\s+(?:o\s+)?(?:level|lvl|lv|nivel|nv)?\.?\s*\d{1,3}\b/;
const RE_LABELED = /\b(?:level|lvl|lv|nivel|nv)\.?\s*(\d{1,3})\b/;
const RE_PLUS = /(?:^|[^\d])(\d{1,3})\s*\+/;
const RE_TIER = /\b(?:t|tiers?)\s*\d{1,2}(?:\s*(?:-|–|ao|a|to)\s*t?\d{1,2})?(?!\d)\s*\+?/g;
// These orbs are also damage and skill names ("31-64 Chaos DoT", "30-50 Divine Shield"): a price only alone or before one of these words.
const PRICE_NEXT =
  'orbs?|budget|starter|start|build|gear|setup|version|variant|investment|upgrades?|farm|total|max|min|ish|each|or|and|to|for|per|divs?|divines?|ex|exalt(?:s|ed)?|chaos|early|mid|late|end|endgame|maps?|mapping|' +
  'orcamento|barat[oa]|inicial|equipamentos?|versao|investimento|ou|e|de|por|para|no|caos|divin[oa]s?|exaltad[oa]s?';
const ORB_NAME = `(?:chaos|caos|divine|exalted)\\b(?!\\s*(?:[/&+]\\s*|-)?(?!(?:${PRICE_NEXT})\\b)[a-z])`;
const AMOUNT_OF = `${ORB_NAME}|(?:divs?|divines|divin[oa]s?|ex|exalts?|exaltad[oa]s?|orbes?\\s+(?:do\\s+caos|divin[oa]s?|exaltad[oa]s?)|links?|points?(?!\\s+blank)|pontos?)\\b`;
// Not after "level" ("Level 90 Divine Farm", "Level 20-40 exalted gear").
const RE_AMOUNT = new RegExp(`(?<!(?:levels?|lvls?|lvs?|nivel|niveis|nv)\\.?\\s*)(?<!\\d\\s*(?:-|–|ao|a|to)\\s*|\\d)\\d+(?:\\s*(?:-|–|ao|a|to)\\s*\\d+)?\\s*\\+?\\s*(?:${AMOUNT_OF})`, 'g');
// A level gives about one passive point: "21-40 points", "40+ points" and "Up to 30 points" say when to change the tree.
const RE_POINTS = /(?:points?|pontos?)$/;
const RE_POINTS_START = /^\d+\s*(?:\+|(?:-|–|ao|a|to)\s*\d)/;
const RE_UP_TO_BEFORE = /\b(?:ate|up to|until|till)\s+(?:o\s+)?$/;
const keepsLevel = (amount, before) => RE_POINTS.test(amount) && (RE_POINTS_START.test(amount) || RE_UP_TO_BEFORE.test(before));

// Start level and act written in a stage title, in English or Portuguese ("Level 15-28 (Act 2)", "Do 15 ao 30", "59+", "Até level 14").
function levelHints(title) {
  const t = fold(cleanTitle(title));
  const act = RE_ACT.exec(t);
  // "Act 4+" and "Acts 4-6" name acts, "T15+" a map tier and "5-10 div" a price: none is a level.
  const lv = t.replace(/\b(?:acts?|atos?)\s*\d(?:\s*(?:-|–|ao|a|to)\s*\d\b)?\s*\+?/g, ' ').replace(RE_TIER, ' ').replace(RE_AMOUNT, (m, at, all) => (!RE_LABELED.test(all) && keepsLevel(m, all.slice(0, at)) ? m : ' '));
  const range = RE_RANGE.exec(lv);
  const labeled = RE_LABELED.exec(lv);
  const plus = RE_PLUS.exec(lv);
  let level = null;
  if (range && Number(range[1]) < Number(range[2])) level = validLevel(Number(range[1]));
  else if (RE_UP_TO.test(lv)) level = 1;
  else if (labeled) level = validLevel(Number(labeled[1]));
  else if (plus) level = validLevel(Number(plus[1]));
  return { level, act: act ? Number(act[1]) : RE_INTERLUDE.test(t) ? INTERLUDE_ACT : null };
}

// PoB, Mobalytics and Maxroll name the equipment slots differently.
const SLOT_ALIASES = {
  weapon: ['weapon 1', 'weapon', 'mainhand', 'main hand', 'weapon1'],
  offhand: ['weapon 2', 'offhand', 'off hand', 'weapon2', 'shield'],
  helmet: ['helmet', 'helm'],
  body: ['body armour', 'body armor', 'body', 'chest'],
  gloves: ['gloves'],
  boots: ['boots'],
  amulet: ['amulet'],
  ring1: ['ring 1', 'ring', 'leftring', 'left ring', 'ring1'],
  ring2: ['ring 2', 'rightring', 'right ring', 'ring2'],
  ring3: ['ring 3', 'extraring', 'extra ring', 'ring3'],
  belt: ['belt'],
};

const SLOT_ORDER = ['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'ring1', 'ring2', 'ring3', 'belt'];

function slotOf(name) {
  const n = fold(name)
    .replace(/([a-z])([0-9])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  for (const [slot, names] of Object.entries(SLOT_ALIASES)) if (names.includes(n) || names.includes(n.replace(/ /g, ''))) return slot;
  const extra = /^(flask|charm)\s*(\d)$/.exec(n);
  return extra ? `${extra[1]}${extra[2]}` : null;
}

// Weapon set 1/2 points and the attribute picked on attribute points (all in "nodes" too), kept only when present.
function treeSets(t) {
  const out = {};
  for (const k of ['set1', 'set2', 'str', 'dex', 'int']) {
    const ids = Array.isArray(t?.[k]) ? t[k].filter((n) => Number.isInteger(n) && n > 0) : [];
    if (ids.length) out[k] = ids;
  }
  return out;
}

// Item and gem art the source gives (poe.ninja): only GGG's image host, same as the window CSP.
const RE_GAME_ICON = /^https:\/\/web\.poecdn\.com\/[^\s"'<>()\\]{1,400}$/;
const gameIcon = (v) => (typeof v === 'string' && RE_GAME_ICON.test(v) ? v : '');

function makeStage(fields) {
  const hints = levelHints(fields.title);
  const sourceLevel = validLevel(fields.level);
  const tree = fields.tree && Array.isArray(fields.tree.nodes) && fields.tree.nodes.length ? fields.tree : null;
  return {
    id: String(fields.id ?? ''),
    title: cleanTitle(fields.title),
    level: sourceLevel ?? hints.level,
    levelFrom: sourceLevel != null ? 'source' : hints.level != null ? 'title' : null,
    act: hints.act,
    userLevel: null,
    skipped: false,
    groups: Array.isArray(fields.groups) ? fields.groups.filter((g) => g && Array.isArray(g.gems) && g.gems.length) : [],
    tree,
    items: Array.isArray(fields.items) ? fields.items.filter((i) => i && i.slot && (i.name || i.mods?.length)) : [],
    notes: String(fields.notes || '').trim(),
  };
}

function hasContent(stage) {
  return Boolean(stage && (stage.groups.length || stage.tree || stage.items.length || stage.notes));
}

function makeBuild(fields) {
  return {
    format: FOLLOW_FORMAT,
    id: String(fields.id || ''),
    name: String(fields.name || '').trim(),
    className: String(fields.className || ''),
    ascendancy: String(fields.ascendancy || ''),
    source: { kind: String(fields.sourceKind || 'pob'), url: String(fields.sourceUrl || '') },
    importedAt: Number(fields.importedAt) || 0,
    notes: String(fields.notes || '').trim(),
    stages: (fields.stages || []).filter(hasContent),
    pob: null,
  };
}

Object.assign(exports, { FOLLOW_FORMAT, fold, cleanTitle, levelHints, slotOf, SLOT_ORDER, treeSets, gameIcon, makeStage, makeBuild });
