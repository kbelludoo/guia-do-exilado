// Usage: node dataParser/import-poe2db-names.mjs [--offline]  (--offline only fixes the keys of the saved file)
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://poe2db.tw/pt/';
const UA = { 'User-Agent': 'guia-do-exilado-data-import (open source, github.com/zahduk/guia-do-exilado)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CATEGORIES = [
  'Claws', 'Daggers', 'Wands', 'One_Hand_Swords', 'One_Hand_Axes', 'One_Hand_Maces', 'Sceptres', 'Spears', 'Flails',
  'Bows', 'Staves', 'Two_Hand_Swords', 'Two_Hand_Axes', 'Two_Hand_Maces', 'Quarterstaves', 'Crossbows', 'Traps', 'Talismans',
  'Quivers', 'Shields', 'Bucklers', 'Foci', 'Gloves', 'Boots', 'Body_Armours', 'Helmets', 'Amulets', 'Rings', 'Belts',
  'Life_Flasks', 'Mana_Flasks', 'Charms', 'Stackable_Currency', 'Omen', 'Waystones', 'Tablet', 'Jewels', 'Relics',
  'Skill_Gems', 'Support_Gems', 'Spirit_Gems',
];

const decode = (s) =>
  s
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .trim();
// Gem links on category pages are absolute ("/pt/Jagged_Edge").
const slugToName = (slug) => decodeURIComponent(slug).replace(/^\/pt\//, '').replace(/_/g, ' ').trim();
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f']/g, '').toLowerCase();

// PoE2DB page addresses drop the apostrophe ("Alphas_Howl"); the game name has it, so the key comes from the app's catalogs.
const dataFile = (name) => JSON.parse(fs.readFileSync(path.resolve('renderer/public/data', name), 'utf8'));
const listOf = (v) => (Array.isArray(v) ? v : Object.keys(v || {}));
const KNOWN = new Map();
for (const name of [
  ...Object.values(dataFile('item-catalog.json').uniques || {}).flatMap((u) => [u.name, u.base]),
  ...listOf(dataFile('unique-icons.json').names),
  ...listOf(dataFile('base-icons.json').names),
]) {
  if (typeof name === 'string' && name.includes("'")) KNOWN.set(name.replace(/'/g, '').toLowerCase(), name.toLowerCase());
}
// "Alphas Howl" → "Alpha's Howl": the apostrophes of the known name go back in, the page's casing stays.
function gameName(name) {
  const known = KNOWN.get(name.toLowerCase());
  if (!known || name.includes("'")) return name;
  let out = '';
  let i = 0;
  for (const ch of known) {
    if (ch === "'") out += "'";
    else out += name[i++];
  }
  return out;
}
const rekey = (obj) =>
  Object.fromEntries(
    Object.entries(obj || {})
      .filter(([, pt]) => !String(pt).startsWith('[DNT'))
      .map(([en, pt]) => [gameName(slugToName(en)), pt]),
  );
const OFFLINE = process.argv.includes('--offline');

async function get(page) {
  const res = await fetch(BASE + page, { headers: UA });
  if (!res.ok) return null;
  return res.text();
}

// A page the site does not have comes back titled with its own address ("Cradle_of_the_Nine").
const isRealTitle = (title) => !!title && !title[1].includes('_');

const classes = {};
const bases = {};
const areas = {};

for (const cat of OFFLINE ? [] : CATEGORIES) {
  const html = await get(cat);
  await sleep(600);
  if (!html) {
    console.warn('falhou', cat);
    continue;
  }
  const title = /<title>([^<]+?) - PoE2DB/.exec(html);
  if (isRealTitle(title)) classes[slugToName(cat)] = decode(title[1]);
  let n = 0;
  for (const m of html.matchAll(/<a class="(?:whiteitem|uniqueitem|currencyitem|gemitem|item_currency)[^"]*"[^>]*href="([^"#?]+)"[^>]*>([^<]{2,80})<\/a>/g)) {
    const en = gameName(slugToName(m[1]));
    const pt = decode(m[2]);
    if (en && pt && !pt.startsWith('[DNT') && !bases[en]) {
      bases[en] = pt;
      n++;
    }
  }
  console.log(cat, '→', classes[slugToName(cat)], n, 'bases');
}

const uniques = {};
const uhtml = OFFLINE ? null : await get('Unique_item');
if (!OFFLINE) await sleep(600);
if (uhtml) {
  for (const m of uhtml.matchAll(/href="\/pt\/([^"#?]+)"><span class="uniqueName">([^<]+)<\/span>/g)) {
    const en = gameName(slugToName(m[1]));
    if (!uniques[en]) uniques[en] = decode(m[2]);
  }
}
// The catalog spells some names without accents ("Mjolner") and the list page skips a few uniques: match folded names,
// then read the missing ones from their own page, whose title is "<name> <base>".
const catalogUniques = Object.values(dataFile('item-catalog.json').uniques || {});
const oldNames = fs.existsSync('renderer/public/data/names-pt.json') ? dataFile('names-pt.json') : {};
const byFold = new Map(Object.entries(uniques).map(([en, pt]) => [fold(en), pt]));
for (const u of OFFLINE ? [] : catalogUniques) {
  if (uniques[u.name] || oldNames.uniques?.[u.name]) continue;
  if (byFold.has(fold(u.name))) {
    uniques[u.name] = byFold.get(fold(u.name));
    continue;
  }
  const basePt = bases[u.base] || oldNames.bases?.[u.base];
  if (!basePt) continue;
  const html = await get(encodeURIComponent(u.name.replace(/'/g, '').replace(/ /g, '_')));
  await sleep(600);
  const title = html && /<title>([^<]+?) - PoE2DB/.exec(html);
  const full = title ? decode(title[1]) : '';
  if (full.endsWith(' ' + basePt)) uniques[u.name] = full.slice(0, -basePt.length - 1).trim();
}
console.log('únicos', Object.keys(uniques).length);

const areaData = JSON.parse(fs.readFileSync(path.resolve('renderer/public/data/areas.json'), 'utf8'));
const slug = (name) => encodeURIComponent(name.replace(/ /g, '_')).replace(/%27/g, "'");
for (const a of OFFLINE ? [] : areaData.areas) {
  if (areas[a.name]) continue;
  // Several areas start with "The" (e.g. The Bone Pits).
  for (const candidate of [a.name, 'The ' + a.name, a.name.replace(/^The /, '')]) {
    const html = await get(slug(candidate));
    await sleep(500);
    const title = html && /<title>([^<]+?) - PoE2DB/.exec(html);
    if (isRealTitle(title)) {
      areas[a.name] = decode(title[1]);
      break;
    }
  }
}
console.log('áreas', Object.keys(areas).length, '/', areaData.areas.length);

// Keeps entries added by other scripts and the names of pages that failed this time.
const file = path.resolve('renderer/public/data/names-pt.json');
const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const out = {
  ...old,
  _source: 'Nomes em português extraídos de poe2db.tw (/pt/), que por sua vez vêm dos dados do jogo.',
  classes: { ...old.classes, ...classes },
  bases: { ...rekey(old.bases), ...bases },
  uniques: { ...rekey(old.uniques), ...uniques },
  areas: { ...old.areas, ...areas },
};
fs.writeFileSync(file, JSON.stringify(out, null, 1));
console.log('classes', Object.keys(classes).length, 'bases', Object.keys(bases).length, 'únicos', Object.keys(uniques).length, 'áreas', Object.keys(areas).length);
