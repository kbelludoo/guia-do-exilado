import fs from 'node:fs';
import path from 'node:path';

const cacheDir = path.join(import.meta.dirname, '.cache-poe2db');
const BASE = 'https://raw.githubusercontent.com/veiset/poe.re/master/poe2/generated';

async function load(file) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const cached = path.join(cacheDir, `poere_${path.basename(file)}`);
  if (!fs.existsSync(cached)) {
    const res = await fetch(`${BASE}/${file}`, { headers: { 'User-Agent': 'poe2-regex-import/1.0' } });
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    fs.writeFileSync(cached, await res.text());
  }
  return JSON.parse(fs.readFileSync(cached, 'utf8'));
}

const NUM = /\(\s*-?[\d.]+\s*[—–-]\s*-?[\d.]+\s*\)|\d+(?:\.\d+)?/g;
const template = (line) => line.replace(/ㅤ/g, '').replace(NUM, '#').trim();
const maxOf = (line) => Math.max(0, ...[...line.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])));

const SINGULAR = {
  tablet: {
    'Unique Monsters have # additional Rare Modifier': 'Unique Monsters have # additional Rare Modifiers',
    'Map contains an additional Abyss': 'Map contains # additional Abysses',
    'Map contains an additional Summoning Circle': 'Map contains # additional Summoning Circles',
    'Map contains an additional Shrine': 'Map contains # additional Shrines',
    'Map contains an additional Essence': 'Map contains # additional Essences',
    'Map contains an additional Strongbox': 'Map contains # additional Strongboxes',
    'Map is inhabited by # additional Rogue Exile': 'Map is inhabited by # additional Rogue Exiles',
    '# extra pack of Monsters around Vaal Beacons in Map': '# extra packs of Monsters around Vaal Beacons in Map',
    'Map contains # additional Azmeri Spirit': 'Map contains # additional Azmeri Spirits',
  },
  relic: {
    'The Merchant has an additional Choice': 'The Merchant has # additional Choices',
  },
};
const MISSING = { tablet: { '#% increased Expedition Monster Rarity in Map': 'expedition' } };

async function rows(id) {
  if (id === 'tablet') {
    const en = (await load('tablet/Generated.Tablet.ENGLISH.json')).tokens;
    const pt = new Map((await load('tablet/Generated.Tablet.PORTUGUESE.json')).tokens.map((t) => [t.id, t.rawText]));
    return en.map((t) => ({ en: template(t.rawText), pt: template(pt.get(t.id) ?? ''), raw: t.rawText, gen: t.options.prefix ? 1 : 2 }));
  }
  const en = await load('relic/Generated.Relic.ENGLISH.json');
  const pt = await load('relic/Generated.Relic.PORTUGUESE.json');
  return en.map((t, i) => ({ en: template(t.name), pt: template(pt[i]?.name ?? ''), raw: t.name, gen: t.affix === 'PREFIX' ? 1 : 2 }));
}

export async function supplement(id, mods) {
  if (!SINGULAR[id]) return;
  const list = await rows(id);
  const find = (en) => {
    const row = list.find((r) => r.en === en);
    if (!row?.pt) throw new Error(`${id}: line not found on poe.re: ${en}`);
    return row;
  };
  for (const [singular, plural] of Object.entries(SINGULAR[id])) {
    const targets = mods.filter((m) => m.en[0] === plural);
    if (!targets.length) throw new Error(`${id}: line not found: ${plural}`);
    const row = find(singular);
    targets.forEach((m) => (m.alt = [{ en: row.en, pt: row.pt }]));
  }
  for (const [en, sub] of Object.entries(MISSING[id] ?? {})) {
    if (mods.some((m) => m.en.includes(en))) continue;
    const row = find(en);
    mods.push({ gen: row.gen, en: [row.en], pt: [row.pt], max: maxOf(row.raw), subs: [sub] });
  }
}

export const POERE_CLASSES = { lflasks: 'Life Flasks', mflasks: 'Mana Flasks', charms: 'Charms' };

// poe.re leaves "maximum" out; PoE2DB and real items have it.
const WORDING = { '#% increased Charges': { en: '#% increased maximum Charges', pt: 'Cargas máximas aumentadas em #%' } };

const EXTRA = {
  flasks: { en: ['recovers # life over # seconds', 'recovers # mana over # seconds', 'consumes # of # charges on use', 'currently has # charges'], pt: ['recupera # de vida em # segundos', 'recupera # de mana em # segundos', 'consome # de # cargas quando usado', 'possui # cargas'] },
  charms: { en: ['lasts # seconds', 'consumes # of # charges on use', 'currently has # charges'], pt: ['dura # segundos', 'consome # de # cargas quando usado', 'possui # cargas'] },
};

export async function classData(id) {
  const name = POERE_CLASSES[id];
  const items = { en: await load('item/Generated.Item.ENGLISH.json'), pt: await load('item/Generated.Item.PORTUGUESE.json') };
  const bases = { en: await load('item/Generated.Basetypes.Item.ENGLISH.json'), pt: await load('item/Generated.Basetypes.Item.PORTUGUESE.json') };
  const at = items.en.findIndex((i) => i.basetype === name);
  const bt = bases.en.findIndex((b) => b.name === name);
  if (at < 0 || bt < 0) throw new Error(`${name} not found on poe.re`);
  const mods = new Map();
  for (const [category, gen] of [['prefix', 1], ['suffix', 2]]) {
    const of = (list) => list[at].categoryRegex.find((c) => c.category === category)?.modifiers ?? [];
    const pt = of(items.pt);
    of(items.en).forEach((m, i) => {
      const p = pt[i];
      if (!p || p.stats.map((s) => s.id).join() !== m.stats.map((s) => s.id).join()) throw new Error(`${name}: rows out of order`);
      const read = m.desc.split('|').map(template);
      const en = read.map((l) => WORDING[l]?.en ?? l);
      const key = `${gen}|${en.join('|')}`;
      const max = Math.max(0, m.stats[0]?.max ?? 0);
      const cur = mods.get(key) ?? { gen, en, pt: p.desc.split('|').map((l, n) => WORDING[read[n]]?.pt ?? template(l)), max: 0, subs: [] };
      cur.max = Math.max(cur.max, max);
      const dec = m.desc.split('|').flatMap((l, n) => (/\d\.\d/.test(l) ? [n] : []));
      if (dec.length) cur.dec = [...new Set([...(cur.dec ?? []), ...dec])];
      mods.set(key, cur);
    });
  }
  return {
    bases: bases.en[bt].items.map((en, i) => ({ en, pt: bases.pt[bt].items[i] ?? en, sub: '' })),
    mods: [...mods.values()],
    extra: EXTRA[id.endsWith('flasks') ? 'flasks' : id],
  };
}
