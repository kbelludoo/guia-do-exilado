// Needs the trade lists the app saved (open one price check before running). Usage: npm run test:stat-match
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('.') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { parseItem } = await import('../renderer/src/parser/item-parser.ts');
const { addStatEntry, linkLocals, statCandidates, findStat, lookupStat, matchLine, tradeKey } = await import('../renderer/src/web/price-check/trade/stat-match.ts');
const { typesFor, lineText } = await import('../renderer/src/web/price-check/filters/util.ts');

const root = path.resolve(import.meta.dirname, '..');
let errors = 0;
let checked = 0;
const same = (got, want, msg) => {
  checked++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    errors++;
    console.log(`ERRO: ${msg}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  }
};

// --- Without the site lists: line reading and the candidate keys ---
const ring = parseItem(fs.readFileSync(path.join(root, 'scripts', 'fixtures', 'items', 'breach-ring.txt'), 'utf8'));
const quality = ring.mods.find((m) => m.kind === 'implicit').lines[0];
same([lineText(quality), quality.find((p) => p.value !== undefined)?.max], ['Maximum Quality is 50%', 40], '"50(40)%" vira valor 50 com base 40');
const keys = (t) => statCandidates(t).map((c) => c.key);
same(keys('10% increased Weapon Damage per 10 Strength').includes('#% increased weapon damage per 10 strength'), true, 'número fixo "per 10"');
same(statCandidates('50% reduced Projectile Range').find((c) => c.key === '#% increased projectile range')?.values, [-50], 'reduced vira increased negativo');
same(statCandidates('Bow Attacks fire an additional Arrow').find((c) => c.key === 'bow attacks fire # additional arrows')?.values, [1], '"an additional Arrow" = 1');
same(keys('+34 to Strength')[0], '# to strength', 'forma normal primeiro');

// A few stats as the trade site writes them.
{
  const index = new Map();
  const textById = new Map();
  const localById = new Map();
  const locals = [];
  for (const [id, text] of [
    ['explicit.stat_644456512', '#% reduced Flask Charges used'],
    ['explicit.stat_537850431', '#% less Spirit'],
    ['explicit.stat_681332047', '#% increased Attack Speed'],
    ['explicit.stat_210067635', '#% increased Attack Speed (Local)'],
    ['enchant.stat_210067635', '#% increased Attack Speed (Local)'],
    ['explicit.stat_554899692', '# Charm Slots'],
    ['explicit.stat_331648983', 'When you Reload, triggers Gemini Surge to alternately\ngain # Cold Surge or # Fire Surge'],
    ['explicit.stat_1', 'gain # Cold Orb or # Fire Orb'],
  ]) {
    const type = id.split('.')[0];
    const key = tradeKey(text);
    textById.set(id, text);
    if (!index.has(key)) index.set(key, new Map());
    addStatEntry(index.get(key), type, { id, text }, localById);
    if (text.endsWith(' (Local)')) locals.push({ type, text: text.slice(0, -8), id });
  }
  linkLocals(index, locals, localById);
  const find = (text, type = 'explicit') => {
    const m = matchLine(index, (id) => textById.get(id), text, [type]);
    return m && [m.hit.id, m.values];
  };
  same(find('17% reduced Flask Charges used'), ['explicit.stat_644456512', [17]], 'o site escreve "reduced": o número fica positivo');
  same(find('10% increased Flask Charges used'), ['explicit.stat_644456512', [-10]], 'e "increased" vira negativo');
  same([find('5% less Spirit')?.[1], find('5% more Spirit')?.[1]], [[5], [-5]], 'o mesmo para "less" e "more"');
  same(find('7% increased Attack Speed', 'enchant'), ['enchant.stat_210067635', [7]], 'velocidade de ataque da corrupção: o site só tem a versão (Local)');
  same(index.get(tradeKey('#% increased Attack Speed')).get('enchant').text, '#% increased Attack Speed', 'e o texto continua como o site escreve');
  same([find('7% increased Attack Speed')?.[0], localById.get('explicit.stat_681332047')], ['explicit.stat_681332047', 'explicit.stat_210067635'], 'com as duas versões, a global responde e lembra a local');
  same(find('+1 Charm Slot'), ['explicit.stat_554899692', [1]], 'forma no singular de um texto no plural');
  same(find('gain 2 Cold Orbs or 3 Fire Orbs'), ['explicit.stat_1', [2, 3]], 'duas palavras no plural');
  const surge = 'When you Reload, triggers Gemini Surge to alternately\ngain ';
  same([find(`${surge}2 Cold Surges or 3 Fire Surges`), find(`${surge}1 Cold Surge or 1 Fire Surge`)], [['explicit.stat_331648983', [2, 3]], ['explicit.stat_331648983', [1, 1]]], 'Double Vision: as duas linhas, no plural e no singular');
}

// --- With the site lists: every line of the real items is found ---
const dataFile = path.join(process.env.APPDATA ?? '', 'guia-do-exilado', 'price-data', 'trade-data-en.json');
if (!fs.existsSync(dataFile)) {
  console.log('Sem as listas do trade salvas pelo app: parte com o site pulada (abra uma checagem de preço e rode de novo).');
} else {
  const index = new Map();
  const textById = new Map();
  for (const g of JSON.parse(fs.readFileSync(dataFile, 'utf8')).stats) {
    for (const e of g.entries) {
      textById.set(e.id, e.text);
      const k = tradeKey(e.text);
      if (!index.has(k)) index.set(k, new Map());
      if (!index.get(k).has(g.id)) index.get(k).set(g.id, { id: e.id, text: e.text });
    }
  }
  const match = (text, types) => {
    for (const c of statCandidates(text)) {
      const hit = findStat(index, c.key, types);
      if (hit) return { id: hit.id, values: c.values };
    }
    // The game's own wordings (EE2 matchers, e.g. the two-line Ritual Dagger implicit), like the app.
    for (const c of statCandidates(text)) {
      const hit = lookupStat(index, (id) => textById.get(id), c.key, types);
      if (hit) return { id: hit.id, values: c.values };
    }
    return null;
  };
  const dir = path.join(root, 'scripts', 'fixtures', 'items');
  for (const file of fs.readdirSync(dir)) {
    const item = parseItem(fs.readFileSync(path.join(dir, file), 'utf8'));
    for (const mod of item.mods) {
      const texts = mod.lines.map(lineText);
      for (let i = 0; i < texts.length; i++) {
        const text = texts[i];
        checked++;
        // Like the app: a mod split over several lines matches joined (up to 4 lines).
        const joined = [4, 3, 2].find((n) => i + n <= texts.length && match(texts.slice(i, i + n).join('\n'), typesFor(mod)));
        if (joined) {
          i += joined - 1;
          continue;
        }
        if (!match(text, typesFor(mod))) {
          errors++;
          console.log(`ERRO: ${file}: linha não reconhecida "${text}"`);
        }
      }
    }
  }
  same(match('10% increased Weapon Damage per 10 Strength', ['explicit']), { id: 'explicit.stat_1791136590', values: [10] }, 'Pillar: id e valor');
  same(match('50% reduced Projectile Range', ['implicit']), { id: 'implicit.stat_3398402065', values: [-50] }, 'arco: id e valor negativo');
  same(match('When you kill a Rare monster, you gain its Modifiers for 60 seconds', ['explicit'])?.id, 'explicit.stat_2913235441', 'Headhunter');

  // Like EE2: one text on several ids of the site, picked by the item (or all searched together).
  const { makePriceData } = await import('./item-fixtures.mjs');
  const data = await makePriceData(JSON.parse(fs.readFileSync(dataFile, 'utf8')));
  const pick = (text, itemClass, rarity = 'Rare', name = '') => {
    const m = data.matchStat(text, ['explicit'], { itemClass, rarity, name });
    return m && { id: m.hit.id, twins: m.hit.twins ?? [], values: m.values };
  };
  const spell = pick('16% more Spell Damage', 'Foci');
  same([spell?.id, spell?.twins, spell?.values], ['explicit.stat_3217704906', [], [16]], 'Focus: "more Spell Damage" busca só o id do Focus');
  same(pick('16% more Spell Damage', 'Staves')?.id, 'explicit.stat_2886964002', 'cajado: "more Spell Damage" do cajado');
  same(pick('16% more Spell Damage', 'Wands')?.id, 'explicit.stat_586295982', 'varinha: "more Spell Damage" da varinha');
  same(pick('10% less Spell Damage', 'Staves')?.values, [-10], '"less Spell Damage" vira valor negativo');
  const slow = data.matchStat('10% reduced Movement Speed', ['explicit'], { itemClass: 'Boots', rarity: 'Rare', name: '' });
  same([slow?.key, slow?.values], ['#% increased movement speed', [-10]], '"reduced Movement Speed": texto do site e valor negativo (pseudo de velocidade)');
  const es = data.matchStat('+50 to maximum Energy Shield', ['explicit'], { itemClass: 'Helmets', rarity: 'Rare', name: '' });
  const { buildSearchQuery } = await import('../renderer/src/web/price-check/trade/pathofexile-trade.ts');
  const { buildPlan } = await import('../renderer/src/web/price-check/filters/create-plan.ts');
  const focus = buildPlan(parseItem(fs.readFileSync(path.join(root, 'scripts', 'fixtures', 'items', 'oracular-focus-more-spell-damage.txt'), 'utf8')), data, 10);
  focus.stats = focus.stats.map((s) => ({ ...s, enabled: /more Spell Damage/.test(s.text) }));
  const ids = buildSearchQuery(focus, 'online', undefined, true).query.stats.flatMap((g) => g.filters.map((f) => f.id));
  same(ids, [spell.id], 'busca simplificada leva o "more Spell Damage" do Focus');
  same([es?.hit.id, data.localOf(es?.hit.id)], ['explicit.stat_3489782002', 'explicit.stat_4052037485'], 'armadura: ES global com a versão (Local) junto, como antes');
  same(pick('Has 2 Charm Slots', 'Belts')?.id, 'explicit.stat_2582079000', 'cinto: Charm Slots do cinto');
  same(pick('+12 to all Attributes', 'Sceptres')?.id, 'explicit.stat_2897413282', 'arma: all Attributes da arma');
  same(pick('+12 to all Attributes', 'Amulets')?.id, 'explicit.stat_1379411836', 'amuleto: all Attributes global');
  same(pick('Dazes on Hit', 'One Hand Maces')?.id, 'explicit.stat_2933846633', 'arma: Dazes on Hit da arma');
  same(pick('Map contains an additional Abyss', 'Tablets'), { id: 'explicit.stat_1070816711', twins: [], values: [] }, 'tábua: "an additional Abyss" sem número no site');
  same(pick('Map contains an additional Abyss', 'Tablets', 'Unique'), { id: 'explicit.stat_3490187949', twins: [], values: [1] }, 'único: "an additional Abyss" = 1 Abyss');
  same(pick('Enemies in your Presence are Blinded', 'Helmets', 'Unique', 'Sandstorm Visage')?.id, 'explicit.stat_1464727508', 'único: escolhe pelo nome');
  same(pick('-1.5 seconds to Minion Revival timer when you cast Bunkerbuster', 'Belts', 'Unique', 'Siegebreaker')?.id, 'explicit.stat_153446468', 'Siegebreaker: menos fora do número no site');
  same(pick('Every 4 seconds, Recover 4 Life for every 0.2 Life Recovery per second from Regeneration', 'Amulets', 'Unique', 'Igniferis')?.id, 'explicit.stat_2262081212', 'Igniferis: número antigo no site');
  same(pick('Whispers of Doom', 'Body Armours', 'Unique')?.id, 'explicit.stat_3849554033', 'keystone fora de joia');
}

if (errors) {
  console.log(`${errors} erro(s) em ${checked} conferências`);
  process.exit(1);
}
console.log(`mods no site: ${checked} conferências OK`);
