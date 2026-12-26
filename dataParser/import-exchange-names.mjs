// Usage: node dataParser/import-exchange-names.mjs <folder with trade-data-en.json and trade-data-pt.json>
// Portuguese names of what the exchange lists, from the two lists the app itself saves (price-data folder of its profile),
// plus the lineage gems poe.ninja prices, already in gem-names-pt.json. Only adds: a name already there stays.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DATA = path.resolve(import.meta.dirname, '../renderer/public/data');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

// "sep" entries are only the headings of the site's list.
const entries = (list) => list.static.flatMap((g) => g.entries).filter((e) => e.id !== 'sep' && e.text);

export function exchangeNames(en, pt) {
  const byId = new Map(entries(pt).map((e) => [e.id, e.text]));
  return Object.fromEntries(entries(en).flatMap((e) => (byId.has(e.id) ? [[e.text, byId.get(e.id)]] : [])));
}

export function addNames(names, found) {
  const known = (n) => ['uniques', 'items', 'monsters', 'bases', 'classes', 'areas'].some((k) => names[k]?.[n] || names[k]?.[n.replace(/'/g, '')]);
  const fresh = Object.fromEntries(Object.entries(found).filter(([n]) => !known(n)));
  return { names: { ...names, items: { ...names.items, ...fresh } }, fresh };
}

const LEVEL = / \(Level (\d+)\)$/;

// The exchange lists only some levels of an item: the missing ones take the name of a listed one, with their own number.
export function otherLevels(names, wanted) {
  const known = Object.entries(names.items).filter(([en, pt]) => LEVEL.test(en) && / \(Nível \d+\)$/.test(pt));
  const byBase = new Map(known.map(([en, pt]) => [en.replace(LEVEL, ''), pt]));
  return Object.fromEntries(
    wanted.flatMap((en) => {
      const pt = byBase.get(en.replace(LEVEL, ''));
      return LEVEL.test(en) && pt ? [[en, pt.replace(/\d+(?=\)$)/, LEVEL.exec(en)[1])]] : [];
    }),
  );
}

function main(folder) {
  const site = exchangeNames(readJson(path.join(folder, 'trade-data-en.json')), readJson(path.join(folder, 'trade-data-pt.json')));
  if (!Object.keys(site).length) throw new Error('empty exchange list');
  const gemsPt = readJson(path.join(DATA, 'gem-names-pt.json')).gems;
  const lineage = readJson(path.join(DATA, 'economy-league-start.json')).items.filter((i) => i.cat === 'LineageSupportGems' && gemsPt[i.name]);
  const file = path.join(DATA, 'names-pt.json');
  const listed = addNames(readJson(file), { ...site, ...Object.fromEntries(lineage.map((i) => [i.name, gemsPt[i.name]])) });
  const rewards = readJson(path.join(DATA, 'runeshape-rewards.json')).rewards.map((r) => r.name);
  const levels = addNames(listed.names, otherLevels(listed.names, rewards));
  fs.writeFileSync(file, JSON.stringify(levels.names, null, 1) + '\n');
  console.log(`${Object.keys(listed.fresh).length + Object.keys(levels.fresh).length} nomes novos`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(path.resolve(process.argv[2]));
