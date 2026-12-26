// Portuguese game wordings the trade site lists in another form ("2 baús raros adicionais", "mais devagar"), from EE2's stats.ndjson (en and pt).
// Keeps only the texts the site lists cannot translate by themselves, so it can be run again after a new league.
// Usage: node --no-warnings dataParser/import-ee2-pt-wordings.mjs "<EE2 renderer/public/data>" (APPDATA must have the trade lists saved by the app)
import fs from 'node:fs';
import path from 'node:path';
import { loadTradeData, makePriceData } from '../scripts/item-fixtures.mjs';

const src = process.argv[2];
if (!src) throw new Error('Informe a pasta renderer/public/data do Exiled-Exchange-2');
const out = path.resolve(import.meta.dirname, '..', 'renderer', 'src', 'parser', 'stat-wordings-pt.ts');
// The parser imports the table: a first run needs the file to exist.
if (!fs.existsSync(out)) fs.writeFileSync(out, 'export const PT_WORDINGS = [];\n');
const lang = await import('../renderer/src/parser/item-lang.ts');
const { buildGameDicts, gameStat } = await import('../renderer/src/parser/item-lang-game.ts');

const trade = loadTradeData();
if (!trade?.pt) throw new Error('Abra uma checagem de preço em português no app antes (precisa das listas do trade salvas)');
const data = await makePriceData(trade.en);
const TYPES = ['explicit', 'implicit', 'fractured', 'enchant', 'rune', 'desecrated', 'crafted', 'sanctum', 'skill'];
const dicts = { ...lang.buildDicts({}, lang.buildStatMap(trade.pt.stats, trade.en.stats, [])), byId: lang.buildStatTexts(trade.pt.stats, trade.en.stats) };
const game = buildGameDicts(dicts);

const read = (l) => fs.readFileSync(path.join(src, l, 'stats.ndjson'), 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)).flatMap((s) => (s.resolve ? s.stats : [s]));
const idOf = (s) => JSON.stringify(s.trade?.ids ?? {}) + s.ref;
const ptById = new Map(read('pt').map((s) => [idOf(s), s]));
const siteIds = new Set(trade.en.stats.flatMap((g) => g.entries.map((e) => e.id.split('|')[0])));

const fill = (t) => {
  let n = 2;
  return t.replace(/#/g, () => String(n++));
};
const translate = (line) => lang.translateItemText(`Classe do Item: Anéis\n--------\n${line}`, dicts).split('\n').pop();
// What the search would use: the same mod and the same numbers.
const search = (line) => {
  const m = data.matchStat(line.replace(/ㅤ/g, ''), TYPES);
  return m ? JSON.stringify([m.hit.id, m.hit.twins ?? [], m.values]) : '';
};

// Some stats list their forms in another order in each language (grounds of the wind skills, jewel colours, damage types): these words tell which is which.
const SAME_WORDS = [
  [/chão.*congelado/i, /chilled/i],
  [/chão.*eletrificado/i, /shocked/i],
  [/chão.*incendiado/i, /ignited/i],
  [/joias? rubi/i, /ruby/i],
  [/joias? esmeralda/i, /emerald/i],
  [/joias? safira/i, /sapphire/i],
  [/joias (rubi|esmeralda|safira)/i, /jewels/i],
  [/dano físico/i, /physical damage/i],
  [/dano de fogo/i, /fire damage/i],
];
const sameWords = (pt, en) => SAME_WORDS.every(([p, e]) => p.test(pt) === e.test(en));

// The matchers of a stat come in the same order in both files; a few have one more in English.
function pairs(en, pt) {
  const kind = (m) => [m.value, m.negate, m.advanced].join();
  const used = new Map();
  const list = [];
  for (const p of pt.matchers ?? []) {
    const k = kind(p);
    const at = used.get(k) ?? 0;
    used.set(k, at + 1);
    const same = en.matchers.filter((m) => kind(m) === k);
    const e = same[at] && sameWords(p.string, same[at].string) ? same[at] : (same.find((m) => sameWords(p.string, m.string)) ?? same[at]);
    if (!e) continue;
    const pl = p.string.split('\n');
    const el = e.string.split('\n');
    if (pl.length === el.length) pl.forEach((l, i) => list.push([l.trim(), el[i].trim()]));
  }
  return list;
}

// Seen in copied items; the site only has the singular, glued to the tablet's implicit.
const SEEN = [['Restam # utilizações', '# uses remaining']];
const all = [...SEEN];
for (const en of read('en')) {
  const pt = ptById.get(idOf(en));
  if (pt && Object.values(en.trade?.ids ?? {}).flat().some((id) => siteIds.has(id))) all.push(...pairs(en, pt));
}
const count = (t) => (t.match(/#/g) ?? []).length;
const meanings = new Map();
for (const [pt, en] of all) meanings.set(pt.toLowerCase(), (meanings.get(pt.toLowerCase()) ?? new Set()).add(search(fill(en))));

const keep = new Map();
const unclear = new Set();
for (const [pt, en] of all) {
  if (pt === en || count(pt) !== count(en) || keep.has(pt + '\n' + en)) continue;
  const ptLine = fill(pt);
  const enLine = fill(en);
  const wanted = search(enLine);
  const got = translate(ptLine);
  // Kept when the item line leads to no mod or to the wrong one, or when the English text has no way back to Portuguese.
  const lost = !!wanted && search(got) !== wanted;
  if (!lost && gameStat(enLine, undefined, game) !== enLine) continue;
  // One Portuguese text for two different mods: nothing in the line tells them apart.
  if (meanings.get(pt.toLowerCase()).size > 1) unclear.add(pt);
  else keep.set(pt + '\n' + en, [pt, en]);
}
const rows = [...keep.values()].sort(([a, x], [b, y]) => a.localeCompare(b, 'pt') || x.localeCompare(y, 'en')).map((r) => `  [${r.map((t) => JSON.stringify(t)).join(', ')}],\n`);
fs.writeFileSync(
  out,
  '// Generated by dataParser/import-ee2-pt-wordings.mjs, only where the trade site lists are not enough.\n' +
    '// [Portuguese game wording, English one]\nexport type Wording = readonly [string, string];\n\n' +
    `export const PT_WORDINGS: readonly Wording[] = [\n${rows.join('')}];\n`,
);
console.log(`${rows.length} textos de ${all.length} em ${path.relative(process.cwd(), out)}; ${unclear.size} com dois sentidos ficaram de fora`);
for (const t of unclear) console.log('  dois sentidos: ' + t);
