// Usage: node dataParser/import-exileui-data.mjs "<source folder>"
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2];
if (!src) {
  console.error('Informe a pasta do Exile-UI.');
  process.exit(1);
}
const outDir = path.resolve('renderer/public/data');
fs.mkdirSync(outDir, { recursive: true });

const areasRaw = JSON.parse(fs.readFileSync(path.join(src, 'data/english/[leveltracker] areas 2.json'), 'utf8'));

const NAME_OVERRIDES = {
  g1_1: 'The Riverbank',
  g1_4: 'The Grelwood',
  g1_5: 'The Red Vale',
  g1_6: 'The Grim Tangle',
  g1_7: 'Cemetery of the Eternals',
  g1_8: 'Mausoleum of the Praetor',
  g1_9: 'Tomb of the Consort',
  g1_10: 'Root Hollow',
  g1_11: 'Hunting Grounds',
  g1_14: 'Manor Ramparts',
  g2_3a: 'Halani Gates',
  g2_7: 'Titan Grotto',
  g2_12: 'The Dreadnought',
  g2_13: 'Trial of the Sekhemas',
  g3_10_airlock: 'Temple of Chaos',
  g4_8b: 'Arastas',
  g4_11_1b: 'Ngakanu',
};

// The source shortens some names to fit its panel ("Halani..."): an area the app already has keeps its name.
const oldFile = path.join(outDir, 'areas.json');
const oldNames = new Map(fs.existsSync(oldFile) ? JSON.parse(fs.readFileSync(oldFile, 'utf8')).areas.map((a) => [a.id, a.name]) : []);

const SMALL = new Set(['of', 'the', 'and', 'to', 'in']);
function titleCase(s) {
  return s
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/^(\p{L})/u, (c) => c.toUpperCase())))
    .join(' ')
    .replace(/'S\b/g, "'s");
}

// One list per act, then the endgame town.
const ACT_IDS = [1, 2, 3, 4, 5, 6, 8];
if (areasRaw.length !== ACT_IDS.length) throw new Error(`a fonte tem ${areasRaw.length} listas, esperava ${ACT_IDS.length}: conferir ACT_IDS`);

// The source recommends nothing for acts 5 and 6: same distance from the monsters as at the end of act 4.
const BELOW_MONSTERS = 5;
// Monster level seen in the game log, where the source has another one.
const MONSTER_LEVEL = { g6_3: 62, g6_4: 63 };
const areas = [];
areasRaw.forEach((list, i) => {
  if (!ACT_IDS[i]) return;
  for (const a of list) {
    const id = a.id.toLowerCase();
    if (id.startsWith('expeditionsubarea')) continue;
    const monsters = ACT_IDS[i] >= 5 && a.lvl ? (MONSTER_LEVEL[id] ?? a.lvl) - BELOW_MONSTERS : null;
    const rec = a.recommendation ? a.recommendation.split('|').map((x) => parseFloat(x)) : monsters ? [monsters, monsters] : null;
    areas.push({
      id,
      act: ACT_IDS[i],
      name: oldNames.get(id) || NAME_OVERRIDES[id] || titleCase(a.name.replace(/ \((blocked|hostile)\)$/, '')),
      town: /_town$/.test(id) || undefined,
      levelMin: rec ? rec[0] : undefined,
      levelMax: rec ? rec[1] : undefined,
    });
  }
});

const header = {
  _source: 'Derivado do Exile-UI (MIT, (c) 2022 Lailloken) — dados originais de Path of Building e poedb.',
};
fs.writeFileSync(path.join(outDir, 'areas.json'), JSON.stringify({ ...header, areas }, null, 1));
console.log(`areas: ${areas.length}`);
