// Usage: node dataParser/build-classes.mjs ["<PoB2 folder>"]
// Classes and ascendancies of the newest passive tree in the local PoB2, with the official Portuguese names from PoE2DB.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { treeJson } = require('../main/src/pob/pob2-data.cjs');

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'renderer', 'public', 'data', 'classes.json');
const BASE = 'https://poe2db.tw/pt/';
const UA = { 'User-Agent': 'guia-do-exilado-data-import (open source, github.com/zahduk/guia-do-exilado)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const decode = (s) =>
  s
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .trim();

// The page title is the passive's name; the ascendancy itself is in the feminine on PoE2DB.
const ASCENDANCY_PT = { 'Spirit Walker': 'Andarilha Espiritual' };

async function ptName(en) {
  if (ASCENDANCY_PT[en]) return ASCENDANCY_PT[en];
  const res = await fetch(BASE + encodeURIComponent(en.replace(/ /g, '_')), { headers: UA });
  await sleep(600);
  // 404 is a page PoE2DB does not have; any other error (429, 5xx) stops the run so good names are never replaced by English.
  if (res.status === 404) return en;
  if (!res.ok) throw new Error(`poe2db ${en}: HTTP ${res.status} (classes.json não foi regravado)`);
  const title = /<title>([^<]+?) - PoE2DB/.exec(await res.text());
  // A blocked or changed page has no such title: stop too.
  if (!title) throw new Error(`poe2db ${en}: página sem título (classes.json não foi regravado)`);
  const pt = decode(title[1]);
  // PoE2DB answers unknown pages with the slug itself as the title.
  return pt && pt !== en.replace(/ /g, '_') ? pt : en;
}

const tree = treeJson(process.argv[2] || '', '');
if (!tree.ok) {
  console.error('PoB2 não encontrado ou sem árvore:', tree.code);
  process.exit(1);
}

const classes = [];
for (const c of tree.data.classes) {
  const ascendancies = [];
  for (const a of c.ascendancies) ascendancies.push({ en: a.name, pt: await ptName(a.name) });
  classes.push({ en: c.name, pt: await ptName(c.name), ascendancies });
  console.log(c.name, '→', classes.at(-1).pt, ascendancies.map((a) => a.pt).join(', '));
}

const data = {
  _source: `Árvore ${tree.data.version} do Path of Building 2 (classes e ascendências) e nomes em português do poe2db.tw/pt/.`,
  generated: new Date().toISOString().slice(0, 10),
  classes,
};
fs.writeFileSync(out, JSON.stringify(data, null, 2) + '\n');
console.log('gravado', path.relative(root, out), classes.length, 'classes');
