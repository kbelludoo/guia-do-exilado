// Usage: npm run test:campaign-art
// Every act of the campaign guide has its picture in renderer/public/art (campaign-detail.component artUrl).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const { CAMPAIGN_ACTS } = await import(pathToFileURL(path.join(root, 'renderer/src/web/leveling/campaign-acts.ts')).href);
const guide = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/guide.json'), 'utf8'));
const artDir = path.join(root, 'renderer/public/art');

// RIFF....WEBP header and a size that is a real picture, not a placeholder.
function assertWebp(file) {
  const full = path.join(artDir, file);
  assert.ok(fs.existsSync(full), `${file} existe`);
  const buf = fs.readFileSync(full);
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'RIFF', `${file}: RIFF`);
  assert.equal(buf.subarray(8, 12).toString('latin1'), 'WEBP', `${file}: WEBP`);
  assert.ok(buf.length > 10_000, `${file}: ${buf.length} bytes`);
}

const acts = guide.acts.filter((a) => a.steps?.length).map((a) => a.act);
assert.equal(acts.length, CAMPAIGN_ACTS, 'atos com etapas = CAMPAIGN_ACTS');
for (const act of acts) assertWebp(`act-${act}.webp`);
assertWebp('endgame.webp');
// Quest items show their picture only when listed here, so every listed one needs its file.
const { itemIconPath } = await import(pathToFileURL(path.join(root, 'renderer/src/web/background/item-icons.ts')).href);
const { items } = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/item-icons.json'), 'utf8'));
for (const name of items) assert.ok(fs.existsSync(path.join(root, 'renderer/public', itemIconPath(name))), `${name}: imagem existe`);
console.log(`imagens da campanha: ${acts.length} atos + endgame OK`);
