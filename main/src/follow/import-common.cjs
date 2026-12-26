'use strict';
// Shared by the Mobalytics and Maxroll readers: gem names from the app's gem catalog and rich-text notes as plain text.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
// Built app first; the source copy serves tests and the dev run before the first build.
const CATALOG_FILES = [
  path.join(ROOT, 'dist', 'guia-do-exilado', 'browser', 'data', 'gem-catalog.json'),
  path.join(ROOT, 'renderer', 'public', 'data', 'gem-catalog.json'),
];
const ITEM_CATALOG_FILES = CATALOG_FILES.map((f) => path.join(path.dirname(f), 'item-catalog.json'));
const MAX_NOTES_CHARS = 8000;
const MAX_NODE_DEPTH = 40;

let catalog = null;
let itemCatalog = null;

// Unique names and mod text by game id (Maxroll), generated from Path of Building by npm run items:catalog.
function loadItemCatalog() {
  if (itemCatalog) return itemCatalog;
  itemCatalog = { uniques: {}, mods: {} };
  for (const file of ITEM_CATALOG_FILES) {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      itemCatalog = { uniques: data.uniques || {}, mods: data.mods || {} };
      break;
    } catch {
      continue;
    }
  }
  return itemCatalog;
}

function uniqueById(id) {
  const u = loadItemCatalog().uniques;
  return Object.hasOwn(u, String(id || '')) ? u[id] : null;
}

function modLinesById(id) {
  const m = loadItemCatalog().mods;
  return Object.hasOwn(m, String(id || '')) ? m[id] : null;
}

function loadCatalog() {
  if (catalog) return catalog;
  const bySlug = new Map();
  const byId = new Map();
  const byTail = new Map();
  for (const file of CATALOG_FILES) {
    let gems;
    try {
      gems = JSON.parse(fs.readFileSync(file, 'utf8')).gems;
    } catch {
      continue;
    }
    for (const [name, g] of Object.entries(gems || {})) {
      const entry = { name, id: String(g.id || ''), support: g.support === true };
      if (g.slug) bySlug.set(String(g.slug), entry);
      if (entry.id) {
        byId.set(entry.id, entry);
        byTail.set(entry.id.split('/').pop(), entry);
      }
    }
    break;
  }
  catalog = { bySlug, byId, byTail };
  return catalog;
}

const ROMAN = /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x)$/;

// "rage-i" → "Rage I" when the catalog does not know the slug.
function humanizeSlug(slug) {
  return String(slug || '')
    .split('-')
    .filter(Boolean)
    .map((w) => (ROMAN.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

// Mobalytics slugs; a repeated name gets "-2" ("herald-of-ash-2").
function gemBySlug(slug) {
  const s = String(slug || '');
  const { bySlug } = loadCatalog();
  return bySlug.get(s) || bySlug.get(s.replace(/-\d+$/, '')) || null;
}

// Game ids; the catalog mixes "Metadata/Items/Gem/" and "Metadata/Items/Gems/".
function gemById(id) {
  const s = String(id || '');
  const { byId, byTail } = loadCatalog();
  return byId.get(s) || byTail.get(s.split('/').pop()) || null;
}

// "Metadata/Items/Gems/SupportGemMagnifiedEffectTwo" → "Magnified Effect Two" when the catalog does not know the id.
function humanizeGameId(id) {
  return String(id || '')
    .split('/')
    .pop()
    .replace(/^(?:Skill|Support)Gem/, '')
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .trim();
}

const BLOCKS = new Set(['paragraph', 'heading', 'listitem', 'quote']);

// Lexical editor JSON (Mobalytics and Maxroll notes) → plain text, one paragraph per line.
function richText(value) {
  if (typeof value === 'string') return stripHtml(value);
  const out = [];
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > MAX_NODE_DEPTH) return;
    if (node.type === 'linebreak') out.push('\n');
    else if (typeof node.text === 'string') out.push(node.text);
    else if (typeof node.label === 'string') out.push(node.label);
    if (node.type === 'listitem') out.push('• ');
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, depth + 1);
    if (BLOCKS.has(node.type)) out.push('\n');
  };
  walk(value?.root ?? value, 0);
  return tidy(out.join(''));
}

function stripHtml(html) {
  return tidy(
    String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h\d)>/gi, '\n')
      .replace(/<[^<>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, '&'),
  );
}

function tidy(text) {
  return text
    .replace(/(?<![ \t])[ \t]+\n/g, '\n')
    .replace(/\n• \n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function joinNotes(parts) {
  const text = parts.filter(Boolean).join('\n\n');
  return text.length > MAX_NOTES_CHARS ? text.slice(0, MAX_NOTES_CHARS - 1).trimEnd() + '…' : text;
}

Object.assign(exports, {
  gemBySlug,
  gemById,
  uniqueById,
  modLinesById,
  humanizeSlug,
  humanizeGameId,
  richText,
  joinNotes,
});
