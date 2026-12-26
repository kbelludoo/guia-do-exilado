// Mods that start checked in the price check (price-check/filters/mod-score.ts).
// The part with whole items needs the trade lists the app saved; without them it is skipped.
// Usage: node --no-warnings scripts/test-mod-score.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadTradeData, makePriceData, root, runner } from './item-fixtures.mjs';

const { checkBest, insideProperty, modScore, totalScore, weightsFor, MAX_CHECKED, MIN_SCORE } = await import('../renderer/src/web/price-check/filters/mod-score.ts');
const { CLASS_TO_CATEGORY } = await import('../renderer/src/web/price-check/filters/item-classes.ts');
const { parseItem } = await import('../renderer/src/parser/item-parser.ts');
const { translateItemText } = await import('../renderer/src/parser/item-lang.ts');
const { buildPlan } = await import('../renderer/src/web/price-check/filters/create-plan.ts');
const { buildIndex, tierCount } = await import('../renderer/src/web/item-check/mod-tiers.ts');
const { test, note, done } = runner('mods marcados');

const amulet = weightsFor('Amulets');
const mod = (key, tier, tiers, tags, roll) => modScore({ key, tier, tiers, tags, roll }, amulet);
const stat = (key, score, extra = {}) => ({ key, kind: 'stat', tradeId: 'explicit.' + key, tag: 'explicit', text: key, value: 1, enabled: false, min: 1, max: null, score, ...extra });
const total = (key, score) => stat(key, score, { tag: 'pseudo', enabled: true });
const prop = (propKey) => ({ ...stat('prop:' + propKey), kind: 'prop', tag: 'property', tradeId: '', propKey, enabled: true, score: undefined });
const on = (stats) => checkBest(stats).filter((s) => s.enabled).map((s) => s.key);

test('todo tipo de equipamento tem pesos; o resto não', () => {
  const gear = Object.keys(CLASS_TO_CATEGORY).filter((c) => /^(weapon|armour|accessory|jewel)/.test(CLASS_TO_CATEGORY[c]));
  assert.deepEqual(gear.filter((c) => !weightsFor(c)), []);
  for (const c of ['Waystones', 'Tablets', 'Charms', 'Relics', 'Life Flasks', '']) assert.equal(weightsFor(c), null, c);
});

test('nota: tier melhor, rolagem melhor e mods sempre procurados valem mais', () => {
  assert.ok(mod('#% to fire resistance', 1, 8, 'Elemental, Fire, Resistance') > mod('#% to fire resistance', 5, 8, 'Elemental, Fire, Resistance'));
  assert.ok(mod('# to maximum life', 2, 10, 'Life', 1) > mod('# to maximum life', 2, 10, 'Life', 0));
  assert.ok(mod('# to spirit', 2, 5) >= MIN_SCORE);
  assert.ok(mod('# to level of all projectile skills', 3, 3) >= MIN_SCORE, 'escada curta: o último tier ainda vale');
  assert.ok(mod('# to maximum mana', 1, 12, 'Mana', 1) < MIN_SCORE);
  assert.equal(mod('# to spirit', 5, 5), 0, 'pior tier de uma escada longa');
});

test('nota: dano de feitiço "more" (sem etiqueta), vida em colar e luva, raio de luz', () => {
  const score = (cls, key, tags, tier = 1, tiers = 8, roll = 0.2) => modScore({ key, tags, tier, tiers, roll }, weightsFor(cls));
  for (const c of ['Wands', 'Staves', 'Foci']) assert.ok(score(c, '#% more spell damage', undefined, 3) >= MIN_SCORE, c);
  for (const c of ['Amulets', 'Gloves']) assert.ok(score(c, '# to maximum life', 'Life', 1, 9, 0.1) >= MIN_SCORE, c);
  assert.ok(score('Daggers', '#% increased light radius', 'Attack, Critical', 1, 3, 1) < MIN_SCORE);
});

test('total só de linhas de um híbrido já contado na defesa não ocupa lugar', () => {
  const hybrid = { modsAt: [0] };
  const life = (id, extra) => stat('# to maximum life', 3, { tradeId: 'explicit.' + id, hidden: true, ...extra });
  const defence = stat('#% increased armour', 3, { ...hybrid });
  const totalLife = (sources) => ({ ...total('total life', 4), sources });
  assert.deepEqual(on([prop('ar'), defence, life('a', hybrid), totalLife(['explicit.a']), stat('fire', 3.5)]), ['prop:ar', 'fire']);
  assert.deepEqual(on([prop('ar'), defence, life('a', hybrid), life('b', { modsAt: [1] }), totalLife(['explicit.a', 'explicit.b'])]), ['prop:ar', 'total life']);
});

test('vida pura somada com a do híbrido na mesma linha continua podendo ser marcada', () => {
  const defence = stat('#% increased armour', 3, { modsAt: [0] });
  assert.deepEqual(on([prop('ar'), defence, stat('# to maximum life', 4, { modsAt: [0, 1] }), stat('fire', 3.5)]), ['prop:ar', '# to maximum life', 'fire']);
  assert.deepEqual(on([prop('ar'), defence, stat('# to maximum life', 4, { modsAt: [0] }), stat('fire', 3.5)]), ['prop:ar', 'fire']);
});

test('Energy Shield máximo do personagem não está no número da peça', () => {
  const on = new Set(['es']);
  assert.deepEqual(['# to maximum energy shield', '#% increased energy shield', '#% increased armour, evasion and energy shield', '#% increased maximum energy shield'].map((k) => insideProperty(k, on)), [true, true, true, false]);
});

test('nota: sem a tabela de tiers ou sem tier continua valendo', () => {
  assert.ok(Number.isFinite(mod('# to spirit', 3, null)));
  assert.ok(Number.isFinite(mod('# to spirit', undefined, null)));
  assert.ok(mod('# to spirit', 12, null) >= 0, 'tier maior que o normal');
});

test('nota: porcentagem do catalisador não conta como etiqueta', () => {
  assert.equal(mod('# to maximum life', 2, 10, 'Life — 20% Increased'), mod('# to maximum life', 2, 10, 'Life'));
});

test('total: vale o melhor mod mais um pouco pelos outros', () => {
  assert.equal(totalScore([stat('a', 3), stat('b', 2), stat('c', 0)]), 3.25);
  assert.equal(totalScore([stat('a', undefined, { tag: 'rune' })]), 0);
});

test('marca no máximo 4, os de maior nota, contando os totais', () => {
  const out = on([total('life', 3.1), stat('a', 5), stat('b', 4), stat('c', 6), stat('d', 3.5), stat('e', 2.9)]);
  assert.equal(out.length, MAX_CHECKED);
  assert.deepEqual(out, ['a', 'b', 'c', 'd']);
});

test('nada bom o bastante: fica como estava', () => {
  assert.deepEqual(on([total('life', 1), stat('a', 2)]), ['life']);
  assert.deepEqual(on([stat('a', undefined, { enabled: true })]), ['a'], 'item sem nota');
});

test('mod já somado no DPS ou na defesa não é marcado', () => {
  const phys = stat('#% increased physical damage', 6);
  const fire = stat('adds # to # fire damage', 5);
  const crit = stat('#% increased critical hit chance', 4);
  assert.deepEqual(on([prop('dps'), phys, fire, crit]), ['prop:dps', crit.key]);
  assert.deepEqual(on([prop('pdps'), phys, fire]), ['prop:pdps', fire.key], 'só DPS físico: o de fogo ainda conta');
  assert.deepEqual(on([phys]), [phys.key], 'sem DPS marcado, o mod pode entrar');
  for (const key of ['# to armour', '#% increased armour and energy shield', '#% increased evasion and energy shield', '# to maximum energy shield', '# to evasion rating'])
    assert.deepEqual(on([prop('es'), stat(key, 6), crit]), ['prop:es', crit.key], key);
});

test('mod híbrido: conta uma vez só', () => {
  const phys = stat('#% increased physical damage', 6, { modsAt: [0] });
  const acc = stat('# to accuracy rating', 6, { modsAt: [0] });
  assert.deepEqual(on([prop('dps'), phys, acc, stat('x', 4, { modsAt: [1] })]), ['prop:dps', 'x'], 'metade já está no DPS');
  assert.deepEqual(on([phys, acc]), [phys.key], 'uma linha por mod');
  const both = stat('#% increased physical damage', 6, { modsAt: [1, 0] });
  assert.deepEqual(on([prop('dps'), both, acc, stat('x', 4, { modsAt: [2] })]), ['prop:dps', 'x'], 'puro e híbrido somados na mesma linha');
});

test('total desmarcado devolve as linhas dele; as de um total marcado seguem ocultas', () => {
  const line = (key) => stat(key, 2, { hidden: true });
  const ele = { ...total('ele', 2), sources: ['explicit.fire', 'explicit.both'] };
  const chaos = { ...total('chaos', 5), sources: ['explicit.both'] };
  const out = checkBest([ele, chaos, line('fire'), line('both'), line('other')]);
  assert.deepEqual(out.map((s) => [s.key, s.enabled, !!s.hidden]), [['ele', false, false], ['chaos', true, false], ['fire', false, false], ['both', false, true], ['other', false, true]]);
});

test('escondido, implícito e runa ficam de fora; estado de fora não muda', () => {
  const list = [stat('h', 6, { hidden: true }), stat('i', 6, { tag: 'implicit' }), stat('r', 6, { tag: 'rune' }), stat('ok', 4)];
  const copy = structuredClone(list);
  assert.deepEqual(on(list), ['ok']);
  assert.deepEqual(list, copy);
});

test('jogo em português: etiquetas traduzidas', () => {
  const pt = 'Classe do Item: Anéis\nRaridade: Raro\nX\nY\n--------\n{ Modificador de Sufixo "Z" (Tier: 3) — Elemental, Fogo, Resistência }\n+30(26-30)% de Resistência a Fogo\n{ Modificador de Prefixo "W" (Tier: 1) — Escudo de Energia — 20% Increased }\n+9 x';
  const empty = new Map();
  const out = translateItemText(pt, { statPtToEn: empty, classes: empty, bases: empty, uniques: empty, items: empty, names: empty });
  assert.match(out, /— Elemental, Fire, Resistance \}/);
  assert.match(out, /— Energy Shield — 20% Increased \}/);
});

const AMULET = `Item Class: Amulets
Rarity: Rare
Test Charm
Solar Amulet
--------
Item Level: 80
--------
{ Prefix Modifier "A" (Tier: 2) }
+46(43-46) to Spirit
{ Prefix Modifier "B" (Tier: 5) — Mana }
+90(80-90) to maximum Mana
{ Suffix Modifier "C" (Tier: 2) }
+2 to Level of all Projectile Skills
{ Suffix Modifier "D" (Tier: 7) — Elemental, Fire, Resistance }
+12(11-15)% to Fire Resistance`;

const trade = loadTradeData();
if (!trade) note('itens inteiros pulados: abra uma checagem de preço no app e rode de novo');
else {
  const data = await makePriceData(trade.en);
  const d = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/craft/Amulets.json'), 'utf8'));
  const index = buildIndex([[...d.mods, ...(d.desecrated ?? [])]]);
  const tiersOf = (text, tier) => tierCount(index, text, tier);
  const marked = (text, tiers, preset = 'pseudo') => buildPlan(parseItem(text), data, 0, preset, tiers).stats.filter((s) => s.enabled).map((s) => s.text);

  test('colar com Spirit e Projectile Skills já vem com os dois', () => {
    assert.deepEqual(marked(AMULET, tiersOf).sort(), ['+2 to Level of all Projectile Skills', '+46 to Spirit']);
  });
  test('híbrido no pior tier não é marcado e a resistência fraca volta à lista', () => {
    const list = buildPlan(parseItem(AMULET), data, 0, 'pseudo', tiersOf).stats;
    assert.ok(!list.find((s) => s.tradeId.startsWith('explicit') && /Fire Resistance/.test(s.text)).hidden);
    const asked = [];
    buildPlan(parseItem(AMULET.replace('+90(80-90) to maximum Mana', '+20(10-20) to Accuracy Rating\n+90(80-90) to maximum Mana')), data, 0, 'pseudo', (text) => (asked.push(text), null));
    assert.ok(asked.length && asked.every((t) => !t.includes('\n')), 'a tabela é lida linha a linha');
  });
  test('opção desligada: só os totais, como antes', () => {
    assert.deepEqual(marked(AMULET, undefined), ['+12% total Elemental Resistance']);
  });
  test('mágico, corrompido duas vezes, texto simples e base não mudam', () => {
    const same = (text, preset) => assert.deepEqual(marked(text, tiersOf, preset), marked(text, undefined, preset));
    same(AMULET.replace('Rarity: Rare\nTest Charm\n', 'Rarity: Magic\n'));
    same(AMULET + '\n--------\nTwice Corrupted');
    same(AMULET.replace(/^\{.*\n/gm, ''));
    same(AMULET, 'base');
  });
}
done();
