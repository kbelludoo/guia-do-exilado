// Usage: npm run instills:data (reads the newest passive tree of the Path of Building PoE2 installed on this PC; set POB2_PATH to pick the folder)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pob2Data = require('../main/src/pob/pob2-data.cjs');
const discovery = require('../main/src/pob/pob-discovery.cjs');

const out = path.join(path.resolve(import.meta.dirname, '..'), 'renderer', 'public', 'data', 'instills.json');

const found = process.env.POB2_PATH || discovery.detectCommonPobInstallation?.();
const pobPath = typeof found === 'string' ? found : found?.path;
if (!pobPath) {
  console.error('Path of Building (PoE2) not found. Set POB2_PATH.');
  process.exit(1);
}
const reply = pob2Data.anointRecipes(pobPath);
const recipes = reply.ok ? reply.data.recipes : [];
const before = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')).recipes.length : 0;
// A tree without recipes (or with far fewer) is a PoB2 still being updated: keep the working file.
if (recipes.length < Math.max(500, before * 0.8)) {
  console.error(`instills.json kept as it was (${recipes.length} recipes read, ${before} before)`, reply.error || '');
  process.exit(1);
}
const lines = recipes.map(({ id, name, stats, recipe, icon }) => JSON.stringify({ id, name, stats, recipe, icon })).join(',\n');
fs.writeFileSync(out, `{"version": ${JSON.stringify(reply.data.version)}, "recipes": [\n${lines}\n]}\n`);
console.log(`instills.json: tree ${reply.data.version}, ${recipes.length} recipes (before: ${before})`);
