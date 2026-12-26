// Needs the trade lists the app saved: open a Portuguese price check once before running. Usage: npm run test:lang
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const lang = await import('../renderer/src/parser/item-lang.ts');
const game = await import('../renderer/src/parser/item-lang-game.ts');
const { parseItem } = await import('../renderer/src/parser/item-parser.ts');

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(process.env.APPDATA ?? '', 'guia-do-exilado', 'price-data');
const read = (f) => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'));
let en;
let pt;
try {
  en = read('trade-data-en.json');
  pt = read('trade-data-pt.json');
} catch {
  console.log('Sem as listas do trade salvas pelo app (price-data). Abra uma checagem de preço em português no app e rode de novo.');
  // GitHub CI has no app data: skipped there, a failure on the maintainer's PC.
  process.exit(process.env.CI ? 0 : 1);
}
const names = JSON.parse(fs.readFileSync(path.join(root, 'renderer', 'public', 'data', 'names-pt.json'), 'utf8'));
const dicts = {
  ...lang.buildDicts(names, lang.buildStatMap(pt.stats, en.stats), lang.buildNameMap(en.items, pt.items, en.static, pt.static)),
  byId: lang.buildStatTexts(pt.stats, en.stats),
};
const g = game.buildGameDicts(dicts);

let errors = 0;
let checked = 0;
const notRead = [];
const fail = (msg) => {
  errors++;
  console.log('ERRO: ' + msg);
};

const bare = (line) =>
  line
    .replace(/ㅤ/g, '')
    .replace(/\(-?\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '')
    .replace(/\s+—\s+(Valor não escalável|Unscalable Value)$/, '')
    .replace(/\s\((rune|runa|implicit|enchant|crafted|fractured|desecrated|augmented)\)$/i, '')
    .trim();

const SAME_TEXT = new Set(['Map contains an additional Essence', 'Has 2 Charm Slot']);

// The app passes the trade id: the implicit charm slot keeps its own Portuguese wording.
{
  const back = game.gameStat('Has 2 Charm Slot', 'implicit.stat_1416292992', g);
  checked++;
  if (back !== 'Tem 2 espaços de patuá') fail(`espaço de patuá com o id do trade voltou como "${back}"`);
}

const items = fs.readFileSync(path.join(root, 'scripts', 'fixtures', 'itens-pt.txt'), 'utf8').replace(/\r/g, '').split(/\n=====\n/);
for (const raw of items) {
  const ptLines = raw.split('\n');
  const enLines = lang.translateItemText(raw, dicts).split('\n');
  if (ptLines.length !== enLines.length) fail(`linhas diferentes depois da tradução: ${ptLines[2]}`);
  const parsed = parseItem(enLines.join('\n'));
  if (!parsed) {
    fail(`não leu o item: ${ptLines[2]}`);
    continue;
  }
  const own = new Set(ptLines.map(bare));
  for (const mod of parsed.mods) {
    for (const parts of mod.lines) {
      const text = parts.map((p) => p.text ?? p.shown ?? '').join('');
      const back = game.gameStat(text, undefined, g);
      checked++;
      if (back === text) {
        notRead.push(text);
        continue;
      }
      // Same English text for two ids with different Portuguese wording: the app picks by trade id, this test cannot.
      if (!own.has(bare(back)) && !SAME_TEXT.has(text)) fail(`"${text}" voltou como "${back}"`);
    }
  }
}

const cases = [
  ['+38% total Elemental Resistance', 'pseudo.pseudo_total_elemental_resistance', '+38% total de Resistências Elementais'],
  ['+55 total maximum Life', 'pseudo.pseudo_total_life', '+55 total de Vida máxima'],
  ['35% increased Movement Speed', 'pseudo.pseudo_increased_movement_speed', '35% de aumento da Velocidade de Movimento'],
  ['2 Empty Suffix Modifiers', 'pseudo.pseudo_number_of_empty_suffix_mods', '2 Modificadores de Sufixo Vazios'],
  ['8 uses remaining (Tablets)', 'pseudo.pseudo_number_of_uses_remaining', '8 usos restantes (tábuas)'],
];
for (const [text, id, want] of cases) {
  checked++;
  const got = game.gameStat(text, id, g);
  if (got !== want) fail(`pseudo "${text}" → "${got}" (esperado "${want}")`);
}
for (const [text, want] of [
  ['Armour: 147', 'Armadura: 147'],
  ['Runic Ward: 292', 'Salvaguarda Rúnica: 292'],
  ['Item Rarity: 15%', 'Raridade de Itens: 15%'],
  ['Total DPS: 512.3', 'DPS Total: 512.3'],
]) {
  checked++;
  const got = game.gameProp(text, g);
  if (got !== want) fail(`propriedade "${text}" → "${got}"`);
}
checked++;
if (g.names.get('Chaos Orb') !== 'Orbe do Caos') fail(`moeda Chaos Orb → ${g.names.get('Chaos Orb')}`);

// Lists from different days (21/12/2026 tests): a group that does not align gets no pair, but the apostrophe of a unique
// ("Runeseekers Call" in names-pt.json) still comes back from the English list, and no wrong pair appears.
{
  const fill = (n, f) => Array.from({ length: n }, (_, i) => ({ type: f(i) }));
  const enG = [{ id: 'weapon', entries: [{ name: "Runeseeker's Call", type: 'Runic Fork', flags: { unique: true } }, ...fill(30, (i) => `Base ${i}`)] }];
  const ptG = [{ id: 'weapon', entries: [{ name: 'Vocação do Caça-runas', type: 'Forcado Rúnico', flags: { unique: true } }, ...fill(10, (i) => `Base pt ${i}`)] }];
  const map = lang.buildNameMap(enG, ptG, [], []);
  const d = lang.buildDicts({ uniques: { 'Runeseekers Call': 'Vocação do Caça-runas' } }, new Map(), map);
  checked += 3;
  if (d.exact.get('runeseekers call') !== "Runeseeker's Call") fail(`nome exato do único: ${d.exact.get('runeseekers call')}`);
  if (map.has('Base pt 3') || map.has('Forcado Rúnico')) fail('listas de dias diferentes geraram par');
  const out = lang.translateItemText('Classe do Item: Varinhas\nRaridade: Único\nVocação do Caça-runas\nForcado Rúnico', d);
  if (!out.includes("Runeseeker's Call")) fail(`único traduzido sem apóstrofo: ${out.split('\n')[2]}`);
}

// The site has the same Portuguese text for the ring/glove leech and the weapon one: the item class tells which.
{
  const item = (cls, line) => lang.translateItemText(`Classe do Item: ${cls}\nRaridade: Raro\nTeste\n--------\n{ Modificador de Sufixo "X" (Nível: 1) }\n${line}`, dicts).split('\n').pop();
  const LIFE = '8.88(8-8.9)% do dano de ataques físicos é roubado como vida';
  for (const [cls, line, want] of [
    ['Arcos', LIFE, 'Leeches 8.88(8-8.9)% of Physical Damage as Life'],
    ['Arcos', LIFE.replace('vida', 'mana'), 'Leeches 8.88(8-8.9)% of Physical Damage as Mana'],
    ['Anéis', LIFE, 'Leech 8.88(8-8.9)% of Physical Attack Damage as Life'],
    ['Luvas', LIFE, 'Leech 8.88(8-8.9)% of Physical Attack Damage as Life'],
  ]) {
    checked++;
    const got = item(cls, line);
    if (got !== want) fail(`roubo em ${cls}: "${got}"`);
  }
  checked++;
  // A roll with a single base value.
  const quality = item('Anéis', 'Qualidade máxima é de 50(40)%');
  if (quality !== 'Maximum Quality is 50(40)%') fail(`faixa de um número só: "${quality}"`);
}

// Game wordings the site lists in another form (singular or plural, "mais devagar", "-5%"): same line as the English client.
{
  const item = (cls, line) => lang.translateItemText(`Classe do Item: ${cls}\nRaridade: Raro\nTeste\n--------\n${line}`, dicts).split('\n').pop();
  const forms = [
    ['Tábua', 'Mapa contém 3(2-3) baús raros adicionais', 'Map contains 3(2-3) additional Rare Chests'],
    ['Tábua', 'Altares ritualísticos no mapa permitem recriar favores mais 3(1-3) vezes', 'Ritual Altars in Map allow rerolling Favours 3(1-3) additional times'],
    ['Tábua', 'Altares ritualísticos no mapa permitem recriar favores mais uma vez', 'Ritual Altars in Map allow rerolling Favours an additional time'],
    ['Tábua', 'Mapa contém 1 altar adicional', 'Map contains an additional Shrine'],
    ['Tábua', 'Mapa contém 2(1-2) essências adicionais', 'Map contains 2(1-2) additional Essences'],
    ['Tábua', 'A névoa de Delírio no mapa se dissipa 28(30-20)% mais devagar', 'Delirium Fog in Map dissipates 28(30-20)% slower'],
    ['Tábua', 'Expedições contêm 1 Relíquia Vaal no mapa', 'Expeditions contain 1 Vaal Relic in Map'],
    ['Cintos', '-30% de dano de ataque físico mínimo', '30% less minimum Physical Attack Damage'],
    ['Cintos', '+30(20-30)% de dano de ataque físico máximo', '+30(20-30)% more maximum Physical Attack Damage'],
    ['Armadilhas', '8.64(8-8.9)% do dano de ataques físicos é roubado como mana', 'Leeches 8.64(8-8.9)% of Physical Damage as Mana'],
    ['Aljavas', '8.64(8-8.9)% do dano de ataques físicos é roubado como mana', 'Leeches 8.64(8-8.9)% of Physical Damage as Mana'],
    ['Luvas', '8.64(8-8.9)% do dano de ataques físicos é roubado como mana', 'Leech 8.64(8-8.9)% of Physical Attack Damage as Mana'],
  ];
  for (const [cls, line, want] of forms) {
    checked++;
    const got = item(cls, line);
    if (got !== want) fail(`${cls}: "${line}" virou "${got}"`);
  }
  const shown = [
    ['Has 2 Charm Slots', 'implicit.stat_1416292992', 'Tem 2 espaços de patuá'],
    ['Hits with this Weapon Impale Frozen Enemies 5 times', 'explicit.stat_2380815789', 'Os ataques com esta arma empalam inimigos congelados 5 vezes'],
    ['Adds Abysses to a Map\n10 uses remaining', 'implicit.stat_2369421690', 'Adiciona Abismos a um mapa\nRestam 10 utilizações'],
  ];
  for (const [text, id, want] of shown) {
    checked++;
    const got = game.gameStat(text, id, g);
    if (got !== want) fail(`"${text}" apareceu como "${got}"`);
  }
}

// The sign may come mid-sentence, and each ground keeps its own element.
{
  const line = (t) => lang.translateItemText(`Classe do Item: Pedras-guia\nRaridade: Raro\nTeste\n--------\n${t}`, dicts).split('\n').slice(4).join('\n');
  const mods = [
    ['Jogadores têm -36(40-36)% de recuperação de vida e de escudo de energia', '36(40-36)% less Recovery Rate of Life and Energy Shield'],
    ['{ Rompido: Profanado: Modificador de Sufixo "de T"(Nível: 1) }', '{ Fractured Suffix Modifier "de T" (Tier: 1) }'],
    ['{ Profanado: Modificador de Sufixo "de T"(Nível: 1) }', '{ Desecrated Suffix Modifier "de T" (Tier: 1) }'],
    ['Habilidades de vento que podem ser potencializadas por superfícies de chão elemental têm 15% de chance\nde serem consideradas como sendo potencializadas por chão incendiado', /Ignited Ground/],
    ['Habilidades de vento que podem ser potencializadas por superfícies de chão elemental têm 15% de chance\nde serem consideradas como sendo potencializadas por chão eletrificado', /Shocked Ground/],
  ];
  for (const [text, want] of mods) {
    const got = line(text);
    checked++;
    if (want instanceof RegExp ? !want.test(got) : !got.includes(want)) fail(`"${text}" virou "${got}"`);
  }
}

// A hostile clipboard text must not freeze the window.
{
  checked++;
  const t0 = performance.now();
  const long = ['{' + ' '.repeat(250) + 'x', '{' + ' '.repeat(5000) + 'x', '{ ' + '" '.repeat(145), '{ x ' + '— '.repeat(145)].join('\n');
  lang.translateItemText(`Classe do Item: Arcos\nRaridade: Raro\nTeste\n--------\n${long}`, dicts);
  parseItem(`Item Class: Bows\nRarity: Rare\nTest\n--------\n${long}`);
  const ms = performance.now() - t0;
  if (ms > 1500) fail(`texto hostil levou ${Math.round(ms)} ms`);
}

if (notRead.length) console.log(`Ficam em inglês (sem par no trade em português), ${notRead.length}:\n  ` + notRead.join('\n  '));
console.log(`${checked} textos conferidos, ${errors} erro(s).`);
process.exit(errors ? 1 : 0);
