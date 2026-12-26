// Usage: npm run items:catalog (reads the Path of Building PoE2 installed on this PC; set POB2_PATH to pick the folder)
// Maxroll names uniques and mods by game id: this maps them to names, bases and mod text.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const discovery = require('../main/src/pob/pob-discovery.cjs');

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'renderer', 'public', 'data', 'item-catalog.json');
const MOD_FILES = ['ModItem.lua', 'ModItemExclusive.lua', 'ModFlask.lua', 'ModCharm.lua', 'ModCorrupted.lua', 'ModJewel.lua'];

const found = process.env.POB2_PATH || discovery.detectCommonPobInstallation?.();
const pobPath = typeof found === 'string' ? found : found?.path;
if (!pobPath) {
  console.error('Path of Building (PoE2) not found. Set POB2_PATH.');
  process.exit(1);
}
const data = path.join(pobPath, 'Data');
const read = (file) => fs.readFileSync(path.join(data, file), 'utf8');
const unquote = (s) => s.replace(/\\(.)/g, '$1');
const STRING = /"((?:[^"\\]|\\.)*)"/g;

// ["Id"] = { type = "Prefix", affix = "x", "line 1", "line 2", statOrder = ... }
function parseMods(text) {
  const mods = {};
  for (const m of text.matchAll(/^\t\["([^"]+)"\] = \{(.*?)statOrder =/gm)) {
    const body = m[2].replace(/\b(?:type|affix)\s*=\s*"(?:[^"\\]|\\.)*",?/g, '');
    const lines = [...body.matchAll(STRING)].map((s) => unquote(s[1])).filter(Boolean);
    if (lines.length) mods[m[1]] = lines;
  }
  return mods;
}

// FlavourText.lua: { ["id"] = "FourUniqueHelmetInt6", ["name"] = "Atziri's Disdain", ... }
function parseUniqueIds(text) {
  const ids = {};
  for (const m of text.matchAll(/\["id"\] = "([^"]+)",\s*\["name"\] = "((?:[^"\\]|\\.)*)"/g)) ids[m[1]] = unquote(m[2]);
  return ids;
}

// Line 2 on: the base, or one "{version:N}Base" per game version (the last is the current one), sometimes after "Version: ..." lines.
function currentBase(lines) {
  let base = '';
  for (const raw of lines) {
    const line = raw.trim();
    const versioned = /^\{(?:version|variant):[\d,]+\}([^{}\d%]+)$/.exec(line);
    if (versioned) base = versioned[1].trim();
    else if (base) break;
    else if (!/^[A-Z]\w*: /.test(line)) return line;
  }
  return base;
}

// Uniques/*.lua: [[ name \n base \n ... ]]
function parseUniqueBases() {
  const bases = {};
  const dir = path.join(data, 'Uniques');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.lua'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const block of text.matchAll(/\[\[\s*\n([^\n]+)\n([\s\S]*?)\]\]/g)) {
      const name = block[1].trim();
      if (!bases[name]) bases[name] = currentBase(block[2].split('\n'));
    }
  }
  return bases;
}

// A missing file means a PoB2 layout change: stop instead of writing a catalog without its mods.
const mods = {};
for (const file of MOD_FILES) {
  const found = parseMods(read(file));
  if (!Object.keys(found).length) throw new Error(`${file}: no mods read, item-catalog.json kept as it was`);
  Object.assign(mods, found);
}
const baseOf = parseUniqueBases();
const uniques = {};
for (const [id, name] of Object.entries(parseUniqueIds(read('FlavourText.lua')))) {
  uniques[id] = { name, base: baseOf[name] || '' };
}
if (!Object.keys(uniques).length) throw new Error('FlavourText.lua: no uniques read, item-catalog.json kept as it was');

fs.writeFileSync(
  out,
  JSON.stringify({ _source: 'Path of Building PoE2, Data/Mod*.lua, FlavourText.lua, Uniques', generated: new Date().toISOString().slice(0, 10), uniques, mods }) + '\n',
);
console.log(`item-catalog.json: ${Object.keys(uniques).length} uniques, ${Object.keys(mods).length} mods, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
