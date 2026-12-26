// Usage: node dataParser/import-atlas-maps.mjs "<PoB2 folder>" "<Exile-UI folder>" (run again on a new league)
// Maps from PoB2 (id and name), bosses from Exile-UI and PoE2DB, Portuguese names from PoE2DB.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Not runs: campsites, the league portal and the vault.
const NOT_A_RUN = /^map(_hildacampsite|uniquemerchant|leagueportal|voidreliquary|hideout)/;

export function readWorldMaps(lua) {
  return lua
    .split(/\nworldAreas\[/)
    .slice(1)
    .map((b) => ({ id: /^"([^"]+)/.exec(b)[1].toLowerCase(), name: /baseName = "([^"]*)"/.exec(b)?.[1] ?? '', isMap: /isMap = true/.test(b) }))
    .filter((a) => a.isMap && a.name && a.id.startsWith('map') && !NOT_A_RUN.test(a.id))
    .map(({ id, name }) => ({ id: id.slice(3).replace(/_noboss$/, ''), name }));
}

// Areas with the same name are one map: the extra ids become "aliases".
export function mergeMaps(world, old, bosses) {
  const known = new Map(old.map((m) => [m.id, m]));
  const byName = new Map();
  for (const a of world) byName.set(a.name, [...(byName.get(a.name) ?? []), a.id]);
  const out = [];
  for (const [name, all] of byName) {
    const ids = [...new Set(all)];
    // Keeps the id the saved runs already use.
    const id = ids.find((i) => known.get(i)?.name.toLowerCase() === name.toLowerCase()) ?? ids.find((i) => known.has(i)) ?? ids.sort((a, b) => a.length - b.length)[0];
    const aliases = ids.filter((i) => i !== id).sort();
    const boss = known.get(id)?.boss ?? ids.map((i) => bosses[i]).find(Boolean) ?? null;
    out.push({ id, name, boss, ...(aliases.length ? { aliases } : {}) });
  }
  const covered = new Set(out.flatMap((m) => [m.id, ...(m.aliases ?? [])]));
  return [...out, ...old.filter((m) => !covered.has(m.id))].sort((a, b) => a.name.localeCompare(b.name));
}

const UNUSED = /\[DNT/;

// Card of each map on PoE2DB's Waystones page: name -> boss, in the short lowercase form of the list ("ultor").
export function readMapCards(html) {
  const out = new Map();
  for (const card of html.slice(html.indexOf('id="EndGameMaps"')).split('<div class="col">').slice(1)) {
    const name = /class="WorldAreas"[^>]*>([^<]+)</.exec(card)?.[1].replace(/&#39;/g, "'");
    if (!name || out.has(name) || UNUSED.test(/FlavourText">([^<]*)/.exec(card)?.[1] ?? '')) continue;
    const bosses = [...(/Boss Fights: ([\s\S]*?)<\/div>/.exec(card)?.[1] ?? '').matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1]).filter((b) => !UNUSED.test(b));
    out.set(name, bosses.map((b) => b.split(',')[0].toLowerCase()).join(' + ') || null);
  }
  return out;
}

async function waystonePages() {
  const page = async (lang) => {
    const res = await fetch(`https://poe2db.tw/${lang}/Waystones`, { headers: { 'User-Agent': 'GuiaDoExilado-import (dados abertos)' } });
    if (!res.ok) throw new Error(`PoE2DB ${lang}: HTTP ${res.status}`);
    return res.text();
  };
  const names = (html) =>
    new Map([...html.matchAll(/<a class="WorldAreas"[^>]*href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2].replace(/&#39;/g, "'")]));
  const [us, br] = await Promise.all([page('us'), page('pt')]);
  const [en, pt] = [names(us), names(br)];
  const translated = Object.fromEntries([...en].filter(([slug, name]) => pt.get(slug) && pt.get(slug) !== name).map(([slug, name]) => [name, pt.get(slug)]));
  return { cards: readMapCards(us), pt: translated };
}

async function main([pobDir, exileUiDir]) {
  if (!pobDir || !exileUiDir) throw new Error('Informe a pasta do PoB2 e a do Exile-UI.');
  const root = path.resolve(import.meta.dirname, '..');
  const file = path.join(root, 'renderer/public/data/atlas-maps.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const world = readWorldMaps(fs.readFileSync(path.join(pobDir, 'Data/WorldAreas.lua'), 'utf8'));
  if (world.length < 100) throw new Error(`só ${world.length} mapas lidos do PoB2: lista mantida como estava`);
  const ui = JSON.parse(fs.readFileSync(path.join(exileUiDir, 'data/english/maps 2.json'), 'utf8')).maps;
  const bosses = Object.fromEntries(Object.entries(ui).map(([id, m]) => [id.toLowerCase(), m.boss]));
  const { cards, pt } = await waystonePages();
  if (cards.size < 100) throw new Error(`só ${cards.size} mapas lidos do PoE2DB: lista mantida como estava`);
  const before = new Set(data.maps.map((m) => m.id));
  const merged = mergeMaps(world, data.maps, bosses).map((m) => ({ ...m, boss: m.boss ?? cards.get(m.name) ?? null }));
  // In the game files but not in the game.
  const unused = (m) => !cards.has(m.name) && !before.has(m.id) && !(m.id in bosses);
  const maps = merged.filter((m) => !unused(m));
  const skipped = merged.filter(unused).flatMap((m) => [m.id, ...(m.aliases ?? [])]);
  fs.writeFileSync(file, JSON.stringify({ ...data, skipped, maps }, null, 1) + '\n');

  const namesFile = path.join(root, 'renderer/public/data/names-pt.json');
  const names = JSON.parse(fs.readFileSync(namesFile, 'utf8'));
  const added = Object.fromEntries(maps.filter((m) => pt[m.name]).map((m) => [m.name, pt[m.name]]));
  names.areas = { ...added, ...names.areas };
  fs.writeFileSync(namesFile, JSON.stringify(names, null, 1) + '\n');
  const missing = maps.filter((m) => !names.areas[m.name]).map((m) => m.name);
  console.log(`${maps.length} mapas (antes ${data.maps.length}), ${missing.length} sem nome em português: ${missing.join(', ')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
