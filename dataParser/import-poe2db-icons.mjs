// Usage: npm run icons:extra (one page per item, 1.2 s apart); -- --maps = only the waystone and tablet pictures
import fs from 'node:fs';
import path from 'node:path';
import { downloadImage } from './lib/safe-download.mjs';

const root = path.resolve(import.meta.dirname, '..');
const miscDir = path.join(root, 'renderer', 'public', 'icons', 'misc');
const extraFile = path.join(root, 'renderer', 'public', 'data', 'icons-extra.json');
const UA = 'Mozilla/5.0 (compatible; guia-do-exilado-import; +https://github.com/zahduk/guia-do-exilado)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(miscDir, { recursive: true });

const ninja = JSON.parse(fs.readFileSync(path.join(root, 'renderer', 'public', 'data', 'icons.json'), 'utf8')).names;
const extra = fs.existsSync(extraFile) ? JSON.parse(fs.readFileSync(extraFile, 'utf8')) : {};
const have = (n) => !!ninja[n.toLowerCase()] || !!extra[n.toLowerCase()];

const want = new Set();
const dir = path.join(root, 'renderer', 'public', 'data', 'craft');
for (const f of fs.readdirSync(dir)) {
  if (f === 'index.json') continue;
  const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const s of d.sockets ?? []) want.add(s.name.en);
  for (const r of [...(d.essences ?? []), ...(d.alloys ?? [])]) if (r.essence?.en) want.add(r.essence.en);
}
const TABLETS = ['Irradiated', 'Overseer', 'Ritual', 'Temple'].map((n) => `${n} Tablet`);
const todo = [...(process.argv.includes('--maps') ? [] : want), ...TABLETS].filter((n) => !have(n));
console.log(`${want.size} nomes no Craft e ${TABLETS.length} tablets, ${todo.length} sem ícone`);

const slug = (n) => n.replace(/['’]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
const get = async (url) => {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
};

const failed = [];

// PoE2DB still serves the 2024 art of these, so they come from the game's own CDN (64 px), which signs each address.
const GAME_ART = {
  'Waystone (Tier 1)': ['2DItems/Maps/EndgameMaps/EndgameMap1', '2a4bc06f7a'],
  'Waystone (Tier 2)': ['2DItems/Maps/EndgameMaps/EndgameMap2', '96fc7f7e65'],
  'Waystone (Tier 3)': ['2DItems/Maps/EndgameMaps/EndgameMap3', 'c9f809ff07'],
  'Waystone (Tier 4)': ['2DItems/Maps/EndgameMaps/EndgameMap4', 'd73d7cd359'],
  'Waystone (Tier 5)': ['2DItems/Maps/EndgameMaps/EndgameMap5', 'dfe401fd22'],
  'Waystone (Tier 6)': ['2DItems/Maps/EndgameMaps/EndgameMap6', 'b3fff34040'],
  'Waystone (Tier 7)': ['2DItems/Maps/EndgameMaps/EndgameMap7', '18461780be'],
  'Waystone (Tier 8)': ['2DItems/Maps/EndgameMaps/EndgameMap8', 'c2d5a0a220'],
  'Waystone (Tier 9)': ['2DItems/Maps/EndgameMaps/EndgameMap9', '5f289352ef'],
  'Waystone (Tier 10)': ['2DItems/Maps/EndgameMaps/EndgameMap10', 'f6b342e4f6'],
  'Waystone (Tier 11)': ['2DItems/Maps/EndgameMaps/EndgameMap11', 'b7cd06b32d'],
  'Waystone (Tier 12)': ['2DItems/Maps/EndgameMaps/EndgameMap12', 'ec43a7ca23'],
  'Waystone (Tier 13)': ['2DItems/Maps/EndgameMaps/EndgameMap13', 'dcaafb634e'],
  'Waystone (Tier 14)': ['2DItems/Maps/EndgameMaps/EndgameMap14', '6038c7e458'],
  'Waystone (Tier 15)': ['2DItems/Maps/EndgameMaps/EndgameMap15', '36fdc2dffa'],
  'Waystone (Tier 16)': ['2DItems/Maps/EndgameMaps/EndgameMap16', '71ae1577e7'],
  'Abyss Tablet': ['2DItems/Currency/PrecursorTablets/PrecursorTabletAbyss', '478e9f6ae2', { w: 1, h: 1 }],
  'Breach Tablet': ['2DItems/Currency/PrecursorTablets/PrecursorTabletBreach', 'b45b6e660e', { w: 1, h: 1 }],
  'Delirium Tablet': ['2DItems/Currency/PrecursorTablets/PrecursorTabletDelirium', '8c2fac816e', { w: 1, h: 1 }],
  'Expedition Tablet': ['2DItems/Currency/PrecursorTablets/PrecursorTabletExpedition', '1f8dc7fd47', { w: 1, h: 1 }],
};
for (const [name, [art, sign, size]] of Object.entries(GAME_ART)) {
  const file = slug(name) + '.png';
  const dest = path.join(miscDir, file);
  try {
    if (!fs.existsSync(dest)) {
      const spec = Buffer.from(JSON.stringify([25, 14, { f: art, ...size, scale: 1, realm: 'poe2' }])).toString('base64url');
      const url = `https://web.poecdn.com/gen/image/${spec}/${sign}/${path.basename(art)}.png`;
      fs.writeFileSync(dest, await downloadImage(url, { hosts: ['web.poecdn.com'], headers: { 'User-Agent': UA } }));
      console.log('ok  ', name);
      await sleep(500);
    }
    extra[name.toLowerCase()] = 'icons/misc/' + file;
  } catch (e) {
    failed.push(name);
    console.log('FALHOU', name, e.message);
  }
}

for (const name of todo) {
  try {
    const html = await (await get(`https://poe2db.tw/us/${slug(name)}`)).text();
    // The first item art on the page is the item's own.
    const m = /https:\/\/cdn\.poe2db\.tw\/image\/Art\/2DItems\/[^"'\\\s)]+\.(?:webp|png)/.exec(html);
    if (!m) throw new Error('sem imagem');
    const file = slug(name) + path.extname(m[0]);
    const dest = path.join(miscDir, file);
    if (!fs.existsSync(dest) || fs.statSync(dest).size < 100) fs.writeFileSync(dest, Buffer.from(await (await get(m[0])).arrayBuffer()));
    extra[name.toLowerCase()] = 'icons/misc/' + file;
    console.log('ok  ', name, '->', m[0].split('/').slice(-2).join('/'));
  } catch (e) {
    failed.push(name);
    console.log('FALHOU', name, e.message);
  }
  await sleep(1200);
}
fs.writeFileSync(extraFile, JSON.stringify(extra));
console.log(`${Object.keys(extra).length} ícones extras; ${failed.length} sem imagem`);
