'use strict';
// Intents are tied to `$type/$tier` tags, not line numbers, so they replay on newer online versions; misfits are reported, never guessed.
const {
  KNOWN_KEYS,
  LINE_PREFIX_RE,
  findTier,
  makeBlock,
  replaceChunk,
  parseBodyLine,
  formatLine,
} = require('./filter-parser.cjs');

const NAME_RE = /^[A-Za-z0-9_.\-<>]{1,80}$/;
const BASE_MAX = 80;
const VISIBILITIES = new Set(['Show', 'Hide']);
const THRESHOLD_KEYS = new Set([
  'StackSize',
  'Quality',
  'AreaLevel',
  'ItemLevel',
  'DropLevel',
  'WaystoneTier',
  'UnidentifiedItemTier',
  'GemLevel',
  'Sockets',
  'Height',
  'Width',
  'BaseArmour',
  'BaseEvasion',
  'BaseEnergyShield',
]);
const THRESHOLD_OPS = new Set(['>=', '<=', '>', '<', '==', '=']);
const THRESHOLD_MAX = 100000;
const WORD_RE = /^[A-Za-z]{1,20}$/;
const byte = (v) => /^\d{1,3}$/.test(v) && Number(v) <= 255;
const intIn = (min, max) => (v) => /^\d{1,6}$/.test(v) && Number(v) >= min && Number(v) <= max;

const ACTION_RULES = {
  SetTextColor: (v) => (v.length === 3 || v.length === 4) && v.every(byte),
  SetBorderColor: (v) => (v.length === 3 || v.length === 4) && v.every(byte),
  SetBackgroundColor: (v) => (v.length === 3 || v.length === 4) && v.every(byte),
  SetFontSize: (v) => v.length === 1 && intIn(1, 100)(v[0]),
  PlayAlertSound: (v) => (v.length === 1 || v.length === 2) && intIn(1, 16)(v[0]) && (v.length === 1 || intIn(0, 300)(v[1])),
  PlayEffect: (v) => (v.length === 1 || (v.length === 2 && v[1] === 'Temp')) && WORD_RE.test(v[0]),
  // `-1` switches off an icon an earlier block with Continue gave the item.
  MinimapIcon: (v) => (v.length === 1 && v[0] === '-1') || (v.length === 3 && intIn(0, 2)(v[0]) && WORD_RE.test(v[1]) && WORD_RE.test(v[2])),
};

const SOUND_KEYS = ['PlayAlertSound', 'PlayAlertSoundPositional', 'CustomAlertSound', 'CustomAlertSoundOptional'];
const SOUND_IDS = 16;
const VOLUME_MAX = 300;
// The game looks for custom sounds next to the filter: a plain file name, never a path.
const SOUND_FILE_RE = /^[^\\/:*?"<>|\u0000-\u001f]{1,100}\.(mp3|wav|ogg)$/i;
const isSoundFile = (f) => typeof f === 'string' && SOUND_FILE_RE.test(f) && !f.startsWith('.') && f.trim() === f;
const volumeOk = (v) => Number.isInteger(v) && v >= 0 && v <= VOLUME_MAX;

function cleanSound(raw) {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || !volumeOk(raw.volume)) return undefined;
  if (raw.kind === 'game' && Number.isInteger(raw.id) && raw.id >= 1 && raw.id <= SOUND_IDS) return { kind: 'game', id: raw.id, volume: raw.volume };
  if (raw.kind === 'custom' && isSoundFile(raw.file))
    return { kind: 'custom', file: raw.file, volume: raw.volume, ...(raw.optional === true ? { optional: true } : {}) };
  return undefined;
}

const isName = (v) => typeof v === 'string' && NAME_RE.test(v);
const cleanTarget = (t) => (t && typeof t === 'object' && isName(t.type) && isName(t.tier) ? { type: t.type, tier: t.tier } : null);
// Kept exactly as written: some filters list part of a name, with a space at the end ("Omen ").
const cleanBase = (b) =>
  typeof b === 'string' && b.trim() && b.length <= BASE_MAX && !/["\u0000-\u001f\u007f]/.test(b) ? b : null;

function validateIntent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const target = cleanTarget(raw.target);
  if (!target) return null;
  switch (raw.type) {
    case 'set-visibility':
      return VISIBILITIES.has(raw.visibility) ? { type: raw.type, target, visibility: raw.visibility } : null;
    case 'set-enabled':
      return typeof raw.enabled === 'boolean' ? { type: raw.type, target, enabled: raw.enabled } : null;
    case 'add-base':
    case 'remove-base': {
      const base = cleanBase(raw.base);
      return base ? { type: raw.type, target, base } : null;
    }
    case 'move-base': {
      const base = cleanBase(raw.base);
      return base && isName(raw.from) ? { type: raw.type, target, from: raw.from, base } : null;
    }
    case 'set-threshold': {
      const ok =
        THRESHOLD_KEYS.has(raw.condition) &&
        THRESHOLD_OPS.has(raw.operator) &&
        Number.isInteger(raw.value) &&
        raw.value >= 0 &&
        raw.value <= THRESHOLD_MAX;
      return ok ? { type: raw.type, target, condition: raw.condition, operator: raw.operator, value: raw.value } : null;
    }
    case 'set-action': {
      // Own keys only: inherited names like "constructor" must not pass as an action.
      const rule = typeof raw.action === 'string' && Object.hasOwn(ACTION_RULES, raw.action) ? ACTION_RULES[raw.action] : null;
      const values = Array.isArray(raw.values) ? raw.values.map(String) : null;
      if (!rule || !values || (values.length && !rule(values))) return null;
      return { type: raw.type, target, action: raw.action, values };
    }
    case 'set-sound': {
      const sound = cleanSound(raw.sound);
      return sound === undefined ? null : { type: raw.type, target, sound };
    }
    default:
      return null;
  }
}

const prefixOf = (text) => LINE_PREFIX_RE.exec(text)[1];
const blockEol = (block) => (block.lines.find((l) => l.eol) || { eol: '\n' }).eol;
const newLinePrefix = (block) => (block.lines[1] ? prefixOf(block.lines[1].text) : block.enabled ? '\t' : '#\t');

function rewriteLine(block, index, key, op, values, quote) {
  const old = block.lines[index];
  const parsed = parseBodyLine(old.text, block.enabled);
  const text = formatLine(prefixOf(old.text), key, op, values, quote, parsed ? parsed.trail : '');
  const lines = block.lines.slice();
  lines[index] = { text, eol: old.eol };
  return makeBlock(lines);
}

function insertLine(block, index, text) {
  const lines = block.lines.slice();
  if (index >= lines.length && lines[lines.length - 1].eol === '') {
    // Inserting after the very last line of the file: the old last line now needs a line break.
    lines[lines.length - 1] = { text: lines[lines.length - 1].text, eol: blockEol(block) };
    lines.push({ text, eol: '' });
  } else {
    lines.splice(index, 0, { text, eol: blockEol(block) });
  }
  return makeBlock(lines);
}

function removeLine(block, index) {
  const lines = block.lines.slice();
  const [removed] = lines.splice(index, 1);
  if (index === lines.length) lines[lines.length - 1] = { text: lines[lines.length - 1].text, eol: removed.eol };
  return makeBlock(lines);
}

// Never switched on with an empty base list (it would catch every item).
function setEnabled(block, enabled) {
  if (block.enabled === enabled) return block;
  if (enabled) {
    const safe = block.lines.slice(1).every((l) => {
      const parsed = parseBodyLine(l.text, false);
      return parsed && KNOWN_KEYS.has(parsed.key) && (parsed.key !== 'BaseType' || parsed.values.length > 0);
    });
    if (!safe) return null;
    return makeBlock(block.lines.map((l, i) => ({ text: i ? l.text.replace(/^#/, '') : l.text.replace(/^([ \t]*)#/, '$1'), eol: l.eol })));
  }
  // The header's `#` goes after its indentation, right before Show/Hide (where the parser looks for it).
  return makeBlock(block.lines.map((l, i) => ({ text: i ? '#' + l.text : l.text.replace(/^([ \t]*)/, '$1#'), eol: l.eol })));
}

// Lists that exclude (`!=`) are left alone.
const baseLineOf = (block, base) =>
  block.conditions.find(
    (c) => c.key === 'BaseType' && (c.op === '' || c.op === '==' || c.op === '=') && (base === undefined || c.values.includes(base)),
  );

function withoutBase(block, base) {
  const cond = baseLineOf(block, base);
  if (!cond) return block;
  const values = cond.values.filter((v) => v !== base);
  const next = rewriteLine(block, cond.line, 'BaseType', cond.op, values, true);
  // An active empty BaseType line would catch every item: the emptied block is switched off.
  return values.length ? next : setEnabled(next, false);
}

function withBase(block, base) {
  const cond = baseLineOf(block);
  if (!cond) return null;
  if (cond.values.includes(base)) return block;
  const next = rewriteLine(block, cond.line, 'BaseType', cond.op, [...cond.values, base], true);
  // A tier that was switched off because its last base left gets switched on again when a base comes back.
  if (!block.enabled && cond.values.length === 0) return setEnabled(next, true) || next;
  return next;
}

// Two tiers with the same rules catch the same items.
const rulesOf = (block) =>
  block.conditions
    .filter((c) => c.key !== 'BaseType')
    .map((c) => `${c.key}${c.op}${c.values.join('|')}`)
    .sort()
    .join(';');

// Generated filters repeat items in a hiding tier further down ("exhide"); the first one in the file wins.
// Tiers with different rules catch different drops, so that case is reported instead of guessed.
function sourceOfBase(filter, intent, targetIndex) {
  const holds = (c) => c.kind === 'block' && c.enabled && !!baseLineOf(c, intent.base);
  const from = findTier(filter, intent.target.type, intent.from);
  if (from >= 0 && from !== targetIndex && holds(filter.chunks[from])) return { index: from };
  // Already in the target tier: taking it from elsewhere would drop the "exhide" copy.
  if (holds(filter.chunks[targetIndex])) return { index: -1 };
  const found = [];
  filter.chunks.forEach((c, i) => {
    if (i !== targetIndex && c.kind === 'block' && c.tag && c.tag.type === intent.target.type && holds(c)) found.push(i);
  });
  if (found.length > 1 && new Set(found.map((i) => rulesOf(filter.chunks[i]))).size > 1) return { ambiguous: true };
  return { index: found.length ? found[0] : -1 };
}

function applyOne(filter, intent) {
  const index = findTier(filter, intent.target.type, intent.target.tier);
  if (index < 0) return { reason: 'tier-missing' };
  const block = filter.chunks[index];
  if (block.fragile) return { reason: 'unsafe-block' };
  const put =(next) => (next ? { filter: next === block ? filter : replaceChunk(filter, index, next) } : null);

  switch (intent.type) {
    case 'set-visibility': {
      const head = block.lines[0];
      const text = head.text.replace(/^([ \t]*#?)(Show|Hide|Minimal)/, `$1${intent.visibility}`);
      const lines = block.lines.slice();
      lines[0] = { text, eol: head.eol };
      return put(makeBlock(lines));
    }
    case 'set-enabled':
      return put(setEnabled(block, intent.enabled)) || { reason: 'unsafe-block' };
    case 'add-base':
      return put(withBase(block, intent.base)) || { reason: 'no-base-list' };
    case 'remove-base':
      return baseLineOf(block, intent.base) ? put(withoutBase(block, intent.base)) : { reason: 'base-missing' };
    case 'move-base': {
      const added = withBase(block, intent.base);
      if (!added) return { reason: 'no-base-list' };
      const source = sourceOfBase(filter, intent, index);
      if (source.ambiguous) return { reason: 'ambiguous' };
      if (source.index >= 0 && filter.chunks[source.index].fragile) return { reason: 'unsafe-block' };
      let next = replaceChunk(filter, index, added);
      if (source.index >= 0) next = replaceChunk(next, source.index, withoutBase(next.chunks[source.index], intent.base));
      return { filter: next };
    }
    case 'set-threshold': {
      const cond = block.conditions.find((c) => c.key === intent.condition);
      if (!cond) return { reason: 'no-condition' };
      return put(rewriteLine(block, cond.line, intent.condition, intent.operator, [String(intent.value)], false));
    }
    case 'set-action': {
      const action = block.actions.find((a) => a.key === intent.action);
      if (!intent.values.length) return put(action ? removeLine(block, action.line) : block);
      if (action) return put(rewriteLine(block, action.line, intent.action, '', intent.values, false));
      const continueAt = block.lines.findIndex((l, i) => i > 0 && (parseBodyLine(l.text, block.enabled) || {}).key === 'Continue');
      const at = continueAt > 0 ? continueAt : block.lines.length;
      return put(insertLine(block, at, formatLine(newLinePrefix(block), intent.action, '', intent.values, false)));
    }
    case 'set-sound':
      return put(withSound(block, intent.sound));
    default:
      return { reason: 'unknown' };
  }
}

// One alert per tier: every sound line goes and the chosen one takes the place of the first (positional stays positional).
function withSound(block, sound) {
  const found = block.actions.filter((a) => SOUND_KEYS.includes(a.key));
  let next = block;
  for (const a of [...found].sort((x, y) => y.line - x.line)) next = removeLine(next, a.line);
  if (!sound) return next;
  const positional = found.length > 0 && found[0].key === 'PlayAlertSoundPositional';
  const line =
    sound.kind === 'game'
      ? formatLine(newLinePrefix(next), positional ? 'PlayAlertSoundPositional' : 'PlayAlertSound', '', [String(sound.id), String(sound.volume)], false)
      : formatLine(newLinePrefix(next), sound.optional ? 'CustomAlertSoundOptional' : 'CustomAlertSound', '', [sound.file], true) + ' ' + sound.volume;
  const continueAt = next.lines.findIndex((l, i) => i > 0 && (parseBodyLine(l.text, next.enabled) || {}).key === 'Continue');
  const at = found.length ? Math.min(found[0].line, next.lines.length) : continueAt > 0 ? continueAt : next.lines.length;
  return insertLine(next, at, line);
}

function applyIntents(filter, intents) {
  let current = filter;
  const unresolved = [];
  (intents || []).forEach((intent, index) => {
    const result = applyOne(current, intent);
    if (result.filter) current = result.filter;
    else unresolved.push({ index, intent, reason: result.reason });
  });
  return { filter: current, unresolved };
}

Object.assign(exports, { validateIntent, cleanTarget, applyIntents, isSoundFile, THRESHOLD_KEYS });
