// Usage: node dataParser/import-map-mods.mjs "<source folder>"
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('Informe a pasta do Exile-UI.');
  process.exit(1);
}
const text = fs.readFileSync(path.join(src, 'data/english/map-info 2.txt'), 'utf8');

const byId = new Map();
let section = null;
let started = false;
let cur = null;
for (const raw of text.split(/\r?\n/)) {
  const line = raw.replace(/;##.*$/, '').trim();
  if (!line) continue;
  const sec = /^\[(.+)\]$/.exec(line);
  if (sec) {
    section = sec[1].trim();
    if (section === 'unknown mod') started = true;
    cur = started ? { pattern: section, type: '', id: '' } : null;
    continue;
  }
  if (!cur) continue;
  const kv = /^(\w+)\s*=\s*(.*)$/.exec(line);
  if (!kv) continue;
  if (kv[1] === 'type') cur.type = kv[2].trim();
  if (kv[1] === 'ID') {
    cur.id = kv[2].trim().padStart(3, '0');
    const entry = byId.get(cur.id) ?? { id: cur.id, type: cur.type, patterns: [] };
    if (cur.pattern !== 'unknown mod') entry.patterns.push(cur.pattern.split('|'));
    byId.set(cur.id, entry);
  }
}

// Wordings confirmed on the trade site (Portuguese copies are translated to its English text); not in the source file.
const EXTRA = {
  '303': { add: [['Abysses in Map spawn # increased Monsters']] },
  '304': { add: [['# additional Rare Monsters are spawned from Abysses in Map', 'Map is overrun by the Abyssal', 'Map contains # additional Abysses']] },
  '306': { add: [['Area contains an additional Incubator Queen'], ['Map contains an additional Incubator Queen']] },
  '309': { add: [['Abyssal Monsters in Map have increased Difficulty and Reward for each closed Pit']] },
  '311': { add: [['Natural Rare Monsters in Area have # extra Abyssal Modifier'], ['Natural Rare Monsters in Map have # extra Abyssal Modifier']] },
  '315': { add: [['Monsters inflict # Grasping Vine on Hit']] },
  '316': { first: [['Players are Marked for Death for # seconds', 'after killing a Rare or Unique monster']] },
};
for (const [id, { add = [], first = [] }] of Object.entries(EXTRA)) {
  const entry = byId.get(id);
  if (!entry) continue;
  const known = (p) => entry.patterns.some((x) => x.join('|') === p.join('|'));
  entry.patterns = [...first.filter((p) => !known(p)), ...entry.patterns, ...add.filter((p) => !known(p))];
}

const file = path.resolve('renderer/public/data/map-mods.json');
// The Portuguese texts come from import-map-mods-pt.mjs: kept by id so running this again does not erase them.
let prev = null;
try {
  prev = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch {
  prev = null;
}
const prevPt = new Map((prev?.mods ?? []).filter((m) => m.ptPatterns).map((m) => [m.id, m.ptPatterns]));
const mods = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)).map((m) => (prevPt.has(m.id) ? { ...m, ptPatterns: prevPt.get(m.id) } : m));
const out = {
  _source: 'Padrões de modificadores de mapa derivados do Exile-UI (MIT, (c) 2022 Lailloken).',
  ...(prev?._sourcePt ? { _sourcePt: prev._sourcePt } : {}),
  mods,
};
fs.writeFileSync(file, JSON.stringify(out, null, 1));
console.log(`map mods: ${mods.length}`);
