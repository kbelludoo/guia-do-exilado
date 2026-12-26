'use strict';
// One broken item in a hand-edited config.json would stop every window from opening: it is left out and the rest opens.
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string';

// Lists missing from an older version are fine; anything that is not a list is not. Without these choices the search still works as text.
const listOrMissing = (v) => v === undefined || v === null || Array.isArray(v);
const validSel = (sel) => isObj(sel) && ('mods' in sel || (listOrMissing(sel.classes) && listOrMissing(sel.options)));

function savedSearch(s) {
  if (!isObj(s) || !isText(s.name) || !Array.isArray(s.variants)) return null;
  const variants = s.variants.filter(isText);
  if (s.variants.length && !variants.length) return null;
  const { sel, ...rest } = s;
  return { ...rest, id: isText(s.id) && s.id ? s.id : randomUUID(), category: isText(s.category) ? s.category : '', variants, ...(validSel(sel) ? { sel } : {}) };
}

function macro(m) {
  return isObj(m) && isText(m.label) && isText(m.command) ? { ...m, id: isText(m.id) && m.id ? m.id : randomUUID() } : null;
}

const cleanList = (list, clean) => list.map(clean).filter((x) => x !== null);
const objectsOnly = (map) => Object.fromEntries(Object.entries(map).filter(([, v]) => isObj(v)));

function cleanItems(cfg) {
  const out = { ...cfg };
  if (isObj(cfg.regex) && Array.isArray(cfg.regex.saved)) out.regex = { ...cfg.regex, saved: cleanList(cfg.regex.saved, savedSearch) };
  if (isObj(cfg.macros) && Array.isArray(cfg.macros.items)) out.macros = { ...cfg.macros, items: cleanList(cfg.macros.items, macro) };
  if (isObj(cfg.mapInfo)) {
    out.mapInfo = { ...cfg.mapInfo };
    for (const k of ['profiles', 'farmProfiles']) if (isObj(cfg.mapInfo[k])) out.mapInfo[k] = objectsOnly(cfg.mapInfo[k]);
  }
  return out;
}

const sizeOf = (v) => (isObj(v) || Array.isArray(v) ? Object.keys(v).length : 0);
function countItems({ regex, macros, mapInfo }) {
  const saved = Array.isArray(regex?.saved) ? regex.saved : [];
  return [saved, macros?.items, mapInfo?.profiles, mapInfo?.farmProfiles, ...saved.map((s) => s?.variants)].reduce((n, v) => n + sizeOf(v), 0);
}

// The file with the broken item stays beside the new one before anything is written over it.
function openConfig(store) {
  const raw = store.read();
  if (!isObj(raw)) return raw;
  const clean = cleanItems(raw);
  if (!isDeepStrictEqual(clean, raw)) {
    const kept = store.keepCopy();
    if (kept) store.write(clean);
    // Something only filled in is not worth a warning.
    if (!kept) store.onProblem({ kind: 'write', file: store.file });
    else if (countItems(clean) < countItems(raw)) store.onProblem({ kind: 'items', file: store.file });
  } else if (store.isMissing()) store.write(raw); // recovered from the copy
  return clean;
}

module.exports = { cleanItems, openConfig };
