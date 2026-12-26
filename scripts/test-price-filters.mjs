// Price check filters (price-check/filters/*) built from the real texts copied from the game.
// The part that matches mods needs the trade lists the app saved (open one price check before running); without them it is skipped.
// Usage: node --no-warnings scripts/test-price-filters.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { EMPTY_DATA, checkQuery, fixtureText, loadFixtures, loadTradeData, makePriceData, ptTranslator, runner } from './item-fixtures.mjs';

const { parseItem } = await import('../renderer/src/parser/item-parser.ts');
const { buildPlan } = await import('../renderer/src/web/price-check/filters/create-plan.ts');
const { createStatFilters } = await import('../renderer/src/web/price-check/filters/create-stat-filters.ts');
const { createBasePlan } = await import('../renderer/src/web/price-check/filters/create-item-filters.ts');
const { applyRange } = await import('../renderer/src/web/price-check/filters/adjust-filters.ts');
const { withRange, uniqueRange, propRange, value, bounds, num, avgRange, nf, typesFor } = await import('../renderer/src/web/price-check/filters/util.ts');
const { pseudoFilters } = await import('../renderer/src/web/price-check/filters/pseudo/pseudo-mods.ts');
const { emptyModifierFilter } = await import('../renderer/src/web/price-check/filters/pseudo/empty-modifiers.ts');
const { propertyFilters, applyQuality } = await import('../renderer/src/web/price-check/filters/pseudo/item-property.ts');
const { mapFilters } = await import('../renderer/src/web/price-check/filters/pseudo/map-property.ts');
const { canonicalClass } = await import('../renderer/src/web/price-check/filters/item-classes.ts');
const { CATALYSTS, TAG_TERMS } = await import('../renderer/src/web/price-check/item-editor/price-catalyst.ts');
const { GAME_TERMS } = await import('../renderer/src/web/background/game-terms.ts');
const { lowerIsBetter } = await import('../renderer/src/web/price-check/trade/stat-extra.ts');
const { emptySockets } = await import('../renderer/src/web/price-check/item-editor/empty-sockets.ts');
const { augCategoryOf, AUG_CLASSES } = await import('../renderer/src/web/price-check/filters/item-classes.ts');
const { numChipsOf } = await import('../renderer/src/web/price-check/filters/num-chips.ts');
const { buildSearchQuery } = await import('../renderer/src/web/price-check/trade/pathofexile-trade.ts');

const { test, note, done } = runner('filtros do price check');
const fixtures = loadFixtures();
const byName = (n) => fixtureText(fixtures, n);
const EXACT = 0;
const BROAD = 10;

// Range sanity shared by every plan.
function checkRanges(label, plan, range) {
  for (const s of plan.stats) {
    for (const k of ['value', 'min', 'max']) if (s[k] !== null && s[k] !== undefined) assert.ok(Number.isFinite(s[k]), `${label}: ${s.text}.${k} = ${s[k]}`);
    if (s.min !== null && s.max !== null) assert.ok(s.min <= s.max, `${label}: ${s.text} min ${s.min} > max ${s.max}`);
    if (s.value === null || s.option !== undefined) continue;
    // Lower is better (EE2 "better": -1): a maximum at or above the value, no minimum.
    if (s.propKey === 'reload_time' || s.lowerBetter) {
      if (s.lowerBetter) assert.equal(s.min, null, `${label}: ${s.text} menor é melhor com mínimo`);
      assert.ok(s.max >= s.value, `${label}: recarga ${s.max} < ${s.value}`);
      continue;
    }
    assert.ok(s.min <= s.value + 1e-9, `${label}: ${s.text} min ${s.min} > valor ${s.value}`);
    const fixed = plan.fixedRange || range === EXACT;
    // Defences and DPS of a unique are searched in whole numbers.
    const step = s.kind === 'prop' && s.lo !== undefined ? 1 : 0.011;
    if (fixed) assert.ok(s.value - s.min < step, `${label}: exato mas ${s.text} min ${s.min} != ${s.value}`);
    // Uniques widen by a share of the roll range (EE2), not of the value.
    const spread = plan.rarity === 'Unique' && s.hi > s.lo ? Math.max(s.lo, s.value - (s.hi - s.lo) * 0.1) : s.value >= 0 ? s.value * 0.9 : s.value * 1.1;
    if (!fixed) assert.ok(s.min >= spread - (s.kind === 'prop' ? 2 : 1.01), `${label}: amplo demais em ${s.text}: ${s.min}`);
  }
  for (const n of ['ilvl', 'quality', 'gemLevel', 'tier', 'sockets', 'gemSockets']) {
    const f = plan.filters[n];
    for (const k of ['min', 'max']) if (f[k] !== null) assert.ok(Number.isFinite(f[k]), `${label}: filtro ${n}.${k}`);
    if (f.enabled) assert.ok(f.min !== null || f.max !== null, `${label}: filtro ${n} ligado sem valor`);
  }
}

// ---------- pure helpers ----------

test('withRange: exato mantém o valor; amplo baixa 10% arredondando para baixo na precisão do valor', () => {
  assert.deepEqual(withRange(62, EXACT), { min: 62, max: null });
  assert.deepEqual(withRange(62, BROAD), { min: 55, max: null });
  assert.deepEqual(withRange(1.5, BROAD), { min: 1.3, max: null });
  assert.deepEqual(withRange(4.88, BROAD), { min: 4.39, max: null });
  assert.deepEqual(withRange(0.15, 100 - 300), { min: 0.45, max: null }); // float noise 0.15 * 3
  assert.deepEqual(withRange(-50, BROAD), { min: -55, max: null });
  assert.deepEqual(withRange(0, BROAD), { min: 0, max: null });
  assert.equal(withRange(1.23456, EXACT).min, 1.23); // the game shows at most two decimals
});

test('withRange e uniqueRange: menor é melhor (EE2 better -1) vira máximo, subindo a porcentagem', () => {
  assert.deepEqual(withRange(-30, EXACT, null, true), { min: null, max: -30 });
  assert.deepEqual(withRange(-30, BROAD, null, true), { min: null, max: -27 });
  assert.deepEqual(withRange(-25, BROAD, null, true), { min: null, max: -22 }); // frasco "25% reduced Charges per use", como o EE2
  assert.deepEqual(withRange(50, BROAD, null, true), { min: null, max: 55 });
  assert.deepEqual(uniqueRange(-30, BROAD, { lo: -30, hi: -20 }, true), { min: null, max: -30 });
  assert.deepEqual(uniqueRange(-25, BROAD, { lo: -30, hi: -20 }, true), { min: null, max: -24 });
  assert.deepEqual(uniqueRange(-21, 50, { lo: -30, hi: -20 }, true), { min: null, max: -20 });
});

test('bounds: parte fixa entra na média e rolagem fora da faixa amplia a faixa (EE2)', () => {
  // Wake of Destruction: "Adds 1 to 30(30-50)" = média 15.5, faixa 15.5 a 25.5.
  const wake = [{ text: 'Adds 1 to ' }, { value: 30, min: 30, max: 50, shown: '30' }, { text: ' Lightning damage to Attacks' }];
  assert.deepEqual(bounds(wake, [1, 30]), { lo: 15.5, hi: 25.5 });
  // Morior Invictus: 265(300-400) is an old roll below the range.
  assert.deepEqual(bounds([{ value: 265, min: 300, max: 400, shown: '265' }, { text: '% increased Armour' }], [265]), { lo: 265, hi: 400 });
  // A number the site keeps fixed ("per 10 Strength") is not a value.
  assert.deepEqual(bounds([{ value: 3, min: 2, max: 4, shown: '3' }, { text: '% increased Damage per 10 Strength' }], [3]), { lo: 2, hi: 4 });
  assert.equal(bounds([{ text: 'Adds 1 to 30 Lightning damage' }], [1, 30]), null);
  assert.deepEqual(uniqueRange(15.5, BROAD, { lo: 15.5, hi: 25.5 }), { min: 15.5, max: null });
  assert.ok(uniqueRange(265, BROAD, { lo: 265, hi: 400 }).min <= 265);
});

test('propRange: recarga só com máximo (menor é melhor), o resto só com mínimo', () => {
  assert.deepEqual(propRange('reload_time', 0.8, BROAD), { min: null, max: 0.88 });
  assert.deepEqual(propRange('aps', 1.1, BROAD), { min: 0.99, max: null });
  assert.deepEqual(propRange('crit', 9.88, EXACT), { min: 9.88, max: null });
});

test('value, bounds, num, avgRange e nf', () => {
  assert.equal(value([]), null);
  assert.equal(value([7]), 7);
  assert.equal(value([96, 151]), 123.5);
  assert.equal(bounds([{ text: 'x' }]), null);
  assert.deepEqual(bounds([{ value: 96, min: 88, max: 101 }, { text: ' to ' }, { value: 151, min: 133, max: 154 }]), { lo: 110.5, hi: 127.5 });
  assert.equal(num('+20%'), 20);
  assert.equal(num('1,25'), 1.25);
  assert.equal(num(undefined), null);
  assert.equal(num('abc'), null);
  assert.equal(avgRange('96-151 (fire), 10-228 (lightning)'), 242.5);
  assert.equal(avgRange(''), 0);
  assert.deepEqual(nf(0, true), { enabled: false, min: 0, max: null });
  assert.deepEqual(nf(5, true), { enabled: true, min: 5, max: null });
});

test('typesFor: origem do mod decide os tipos procurados no site', () => {
  assert.deepEqual(typesFor({ kind: 'prefix', origin: 'fractured', lines: [] }), ['fractured', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'suffix', origin: 'crafted', lines: [] }), ['crafted', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'suffix', origin: 'desecrated', lines: [] }), ['desecrated', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'implicit', lines: [] }), ['implicit', 'explicit']);
  assert.deepEqual(typesFor({ kind: 'rune', lines: [] }), ['rune', 'implicit']);
  assert.deepEqual(typesFor({ kind: 'enchant', origin: 'corrupted', lines: [] }), ['enchant']);
});

test('canonicalClass: singular e plural do jogo', () => {
  assert.equal(canonicalClass('Tablet'), 'Tablets');
  assert.equal(canonicalClass('Rings'), 'Rings');
  assert.equal(canonicalClass(' Bows '), 'Bows');
  assert.equal(canonicalClass('Tower Augment'), 'Tablets');
  assert.equal(canonicalClass('Something New'), 'Something New');
  assert.equal(canonicalClass(''), '');
});

const stat = (key, v, extra = {}) => ({ key, kind: 'stat', tradeId: 'explicit.' + key, tag: 'explicit', text: key.replace('#', v), value: v, enabled: false, min: v, max: null, ...extra });

test('pseudoFilters: resistências somadas, vida com força x2, mods somados vão para "Ocultos"', () => {
  const fire = stat('#% to fire resistance', 30);
  const all = stat('#% to all elemental resistances', 10);
  const life = stat('# to maximum life', 50);
  const str = stat('# to strength', 20);
  const out = pseudoFilters([fire, all, life, str], EXACT);
  const by = Object.fromEntries(out.map((s) => [s.tradeId, s]));
  assert.equal(by['pseudo.pseudo_total_elemental_resistance'].value, 60);
  assert.equal(by['pseudo.pseudo_total_life'].value, 90);
  assert.equal(by['pseudo.pseudo_total_fire_resistance'].value, 40);
  assert.equal(by['pseudo.pseudo_total_fire_resistance'].hidden, true);
  assert.ok(fire.hidden && all.hidden && life.hidden && str.hidden);
  assert.ok(!out.some((s) => s.tradeId === 'pseudo.pseudo_total_strength'), 'força já usada na vida');
});

test('pseudoFilters: valores nulos e lista vazia não somam', () => {
  assert.deepEqual(pseudoFilters([], BROAD), []);
  assert.deepEqual(pseudoFilters([stat('# to maximum life', null)], BROAD), []);
});

// Like EE2 (pseudo sources include augments): Behemoth Suit, debug log #286, 32% + 36% from the rune.
test('pseudoFilters: runas entram na soma; resistência ao caos só de uma runa fica oculta e desligada', () => {
  const out = pseudoFilters([stat('#% to lightning resistance', 32), stat('#% to cold resistance', 36, { tag: 'rune' })], EXACT);
  assert.equal(out.find((s) => s.tradeId === 'pseudo.pseudo_total_elemental_resistance').value, 68);
  const chaos = pseudoFilters([stat('#% to chaos resistance', 13, { tag: 'rune' })], EXACT)[0];
  assert.deepEqual([chaos.tradeId, chaos.enabled, chaos.hidden], ['pseudo.pseudo_total_chaos_resistance', false, true]);
  const mixed = pseudoFilters([stat('#% to chaos resistance', 13, { tag: 'rune' }), stat('#% to chaos resistance', 20)], EXACT)[0];
  assert.deepEqual([mixed.value, mixed.enabled, mixed.hidden], [33, true, undefined]);
});

test('pseudoFilters: movimento só do implícito não vira pseudo; empate de elementos não gera "maior elemento"', () => {
  assert.deepEqual(pseudoFilters([stat('#% increased movement speed', 10, { tag: 'implicit' })], EXACT), []);
  const out = pseudoFilters([stat('#% to fire resistance', 20), stat('#% to cold resistance', 20)], EXACT);
  assert.deepEqual(out.map((s) => s.tradeId), ['pseudo.pseudo_total_elemental_resistance']);
});

const ring = parseItem(byName('items/breach-ring.txt'));
const bow = parseItem(byName('items/obliterator-bow.txt'));

test('emptyModifierFilter: anel raro com 2 prefixos = 1 prefixo vazio; cheio, corrompido ou normal = nada', () => {
  const e = emptyModifierFilter(ring, [], false, false);
  assert.deepEqual({ id: e.tradeId, text: e.text, v: e.value, on: e.enabled, hidden: e.hidden }, { id: 'pseudo.pseudo_number_of_empty_prefix_mods', text: '1 Empty Prefix Modifiers', v: 1, on: false, hidden: true });
  assert.equal(emptyModifierFilter(ring, [], false, true).enabled, true);
  assert.equal(emptyModifierFilter({ ...ring, itemClass: 'Tablet', prefixes: 2, suffixes: 2 }, [], false, true), null, 'tábua cheia');
  assert.equal(emptyModifierFilter(bow, [], false, false), null);
  assert.equal(emptyModifierFilter({ ...ring, corrupted: true }, [], false, false), null);
  assert.equal(emptyModifierFilter(ring, [], true, false), null);
  assert.equal(emptyModifierFilter(parseItem(byName('gemas-emocoes-reliquias#9')), [], false, false), null);
  assert.equal(emptyModifierFilter(parseItem(byName('EXEMPLOS_ITENS#1')), [], false, false), null);
});

// Site texts of "+# to maximum Life" (/api/trade/data/stats, 21/12/2026): English and Portuguese share the URL since 18/12.
test('listas do site: idioma trocado (cache do HTTP) é recusado; o certo passa', () => {
  const { siteDataLang } = createRequire(import.meta.url)('../main/src/trade/trade-site.cjs');
  const lists = (text) => ({ stats: [{ id: 'explicit', entries: [{ id: 'explicit.stat_3299347043', text, type: 'explicit' }] }] });
  const en = lists('# to maximum Life');
  const pt = lists('# de vida máxima');
  assert.equal(siteDataLang(en, 'en'), true);
  assert.equal(siteDataLang(pt, 'pt'), true);
  assert.equal(siteDataLang(pt, 'en'), false, 'português salvo como inglês');
  assert.equal(siteDataLang(en, 'pt'), false, 'inglês salvo como português');
  assert.equal(siteDataLang({ stats: [] }, 'en'), false, 'lista vazia');
  const trade = loadTradeData();
  if (trade?.en) assert.equal(siteDataLang(trade.en, 'en'), true, 'trade-data-en.json salvo pelo app está em inglês');
});

test('emptyModifierFilter: runa "+1 Suffix Modifier allowed" abre um sufixo a mais', () => {
  const runeStat = { ...stat('# suffix modifier allowed', 1), text: '+1 Suffix Modifier allowed' };
  const full = { ...ring, prefixes: 3, suffixes: 3 };
  assert.equal(emptyModifierFilter(full, [], false, false), null);
  const e = emptyModifierFilter(full, [runeStat], false, false);
  assert.deepEqual([e.tradeId, e.value], ['pseudo.pseudo_number_of_empty_suffix_mods', 1]);
});

test('amplo não passa do mínimo do tier (EE2): faixa do mod, valor fixo e lados trocados', () => {
  assert.deepEqual(withRange(62, BROAD, { lo: 60, hi: 70 }), { min: 60, max: null });
  assert.deepEqual(withRange(62, BROAD, { lo: 40, hi: 70 }), { min: 55, max: null });
  assert.deepEqual(withRange(5, BROAD, { lo: 5, hi: 5 }), { min: 5, max: null });
  assert.deepEqual(withRange(62, EXACT, { lo: 60, hi: 70 }), { min: 62, max: null });
  assert.deepEqual(withRange(-30, BROAD, { lo: -30, hi: -28 }, true), { min: null, max: -28 });
});

test('propertyFilters (arco): DPS físico, elemental e total pelas propriedades', () => {
  const props = Object.fromEntries(propertyFilters(bow, EXACT).map((s) => [s.propKey, s]));
  assert.ok(Math.abs(props.pdps.value - 296.5 * 1.1) < 1e-9);
  assert.ok(Math.abs(props.edps.value - 242.5 * 1.1) < 1e-9);
  assert.ok(Math.abs(props.dps.value - 539 * 1.1) < 1e-9);
  assert.equal(props.dps.text, 'Total DPS: 592.9');
  assert.equal(props.dps.enabled, true);
  assert.deepEqual([props.aps.min, props.crit.min, props.aps.enabled], [1.1, 9.88, false]);
  assert.deepEqual(propertyFilters(ring, BROAD), []);
});

test('applyQuality: simular qualidade igual à atual não muda nada; 0% sobe para 20%', () => {
  const plan = { stats: propertyFilters(bow, EXACT), simQuality: null };
  const same = applyQuality(plan, bow, 20, EXACT);
  assert.equal(same.simQuality, null);
  assert.deepEqual(same.stats.map((s) => s.value), plan.stats.map((s) => s.value));
  const zero = { ...bow, quality: 0 };
  const up = applyQuality({ stats: propertyFilters(zero, EXACT), simQuality: null }, zero, 20, EXACT);
  const pd = up.stats.find((s) => s.propKey === 'pdps');
  // Quality multiplies the whole number, "increased" included.
  assert.ok(Math.abs(pd.value - 326.15 * 1.2) < 1e-6, String(pd.value));
  assert.equal(up.simQuality, 20);
});

test('createBasePlan: raridade, ilvl, qualidade e encaixes do anel e do arco', () => {
  const r = createBasePlan(ring);
  assert.deepEqual([r.mode, r.category, r.baseType, r.title, r.subtitle, r.filters.ilvl.min, r.filters.rarity.value], ['search', 'accessory.ring', 'Breach Ring', 'Golem Finger', 'Breach Ring', 79, 'rare']);
  const b = createBasePlan(bow);
  assert.deepEqual([b.sockets.total, b.filters.sockets.enabled, b.filters.quality.min], [2, false, 20]);
  const jewelled = createBasePlan(parseItem(['Item Class: Two Hand Swords', 'Rarity: Rare', 'Test Edge', 'Ornate Longsword', '--------', 'Sockets: J ', '--------', 'Item Level: 80', '--------', 'Corrupted'].join('\n')));
  assert.deepEqual([jewelled.sockets.total, jewelled.filters.sockets], [0, { enabled: false, min: null, max: null }], 'encaixe de joia não conta como encaixe de runa');
  const normal = createBasePlan(parseItem(byName('EXEMPLOS_ITENS#1')));
  assert.deepEqual([normal.rarity, normal.subtitle, normal.filters.rarity.value], ['Normal', '', 'normal']);
});

test('números do cabeçalho: ficam na tela com 0 ou vazios, e o máximo escrito não some', () => {
  const plan = createBasePlan(parseItem(fs.readFileSync(new URL('./fixtures/items/obliterator-bow.txt', import.meta.url), 'utf8')));
  const start = plan.filters;
  const keys = (filters) => numChipsOf({ ...plan, filters }, start).map((c) => c.key);
  const all = keys(start);
  assert.deepEqual(all, ['ilvl', 'quality', 'sockets']);
  const cleared = Object.fromEntries(Object.entries(start).map(([k, v]) => [k, typeof v === 'object' && v && 'min' in v ? { ...v, min: 0, max: null } : v]));
  assert.deepEqual(keys(cleared), all);
  assert.deepEqual(numChipsOf({ ...plan, unique: { name: 'x', type: 'y' } }, start).map((c) => c.key), ['quality', 'sockets'], 'único escolhido');
});

test('encaixes vazios: runas iguais ou somadas numa linha contam uma a uma, e uma runa de vários efeitos conta uma vez', () => {
  const augments = JSON.parse(fs.readFileSync(new URL('../renderer/public/data/augments.json', import.meta.url), 'utf8'));
  const cats = new Set(augments.flatMap((a) => a.effects.flatMap((e) => e.cats)));
  assert.deepEqual([...AUG_CLASSES].filter((c) => c !== 'Shields' && !cats.has(augCategoryOf(c))), [], 'classe sem runa nenhuma');
  const empty = (cls, sockets, ...runes) => emptySockets(parseItem([`Item Class: ${cls}`, 'Rarity: Rare', 'Test Item', 'Test Base', '--------', `Sockets: ${sockets} `, '--------', 'Item Level: 80', ...(runes.length ? ['--------', ...runes.map((r) => `${r} (rune)`)] : [])].join('\n')), augments);
  assert.equal(empty('Helmets', 'S S'), 2);
  assert.equal(empty('Helmets', 'S S', '40% increased Armour, Evasion and Energy Shield'), 0, 'duas Perfect Iron');
  assert.equal(empty('Helmets', 'S S', '20% increased Armour, Evasion and Energy Shield'), 1);
  assert.equal(empty('Boots', 'S S', '+36% to Fire Resistance'), 0);
  assert.equal(empty('Body Armours', 'S S S', '+32% to Fire Resistance'), 1, 'Greater com Desert');
  assert.equal(empty('Bows', 'S S S', 'Adds 2 to 60 Lightning Damage'), 1, 'duas Greater Storm');
  assert.equal(empty('Helmets', 'S S', 'Unknown rune line'), 1);
  const two = augments.find((a) => a.kind === 'rune' && a.effects.length === 2 && a.effects.every((e) => e.cats.includes('Gloves')));
  const lines = two.effects.map((e) => { let i = 0; return e.text.replace(/#/g, () => e.values[i++]); });
  assert.equal(empty('Gloves', 'S S', ...lines), 1, two.name);
  assert.equal(empty('Two Hand Swords', 'J'), 0, 'encaixe de joia');
});

test('catalisador: toda etiqueta tem nome nos dois idiomas, igual ao que o jogo escreve', () => {
  const tags = CATALYSTS.flatMap((c) => c.tags);
  assert.deepEqual(tags.map((x) => GAME_TERMS[TAG_TERMS[x]]?.en), tags);
  // Taken from real Portuguese items.
  const pt = ['Vida', 'Mana', 'Armadura', 'Evasão', 'Escudo de Energia', 'Físico', 'Fogo', 'Frio', 'Eletricidade', 'Caos', 'Ataque', 'Conjurador', 'Velocidade', 'Atributo', 'Lacaio'];
  assert.deepEqual(tags.map((x) => GAME_TERMS[TAG_TERMS[x]].pt), pt);
});

test('sem as listas do site: nenhuma linha reconhecida, todas em "não reconhecidas", sem erro', () => {
  for (const f of fixtures.filter((x) => x.lang === 'en')) {
    const it = parseItem(f.text);
    for (const preset of ['pseudo', 'base']) {
      const plan = buildPlan(it, EMPTY_DATA, BROAD, preset);
      checkRanges(f.name, plan, BROAD);
      if (plan.mode !== 'search' || plan.gem) continue;
      assert.ok(!plan.stats.some((s) => s.kind === 'stat' && s.tag !== 'pseudo'), `${f.name}: stat sem lista do site`);
    }
  }
  const p = buildPlan(ring, EMPTY_DATA, BROAD);
  assert.equal(p.unmatched.length, 6);
});

test('gemas: encaixes "G" contados; ligado de 3 para cima como no EE2', () => {
  for (const [file, n, on] of [['items/gem-ethereal-knives-dagger.txt', 4, true], ['items/gem-shroud-dagger.txt', 3, true], ['gemas-emocoes-reliquias#1', 2, false]]) {
    assert.deepEqual(buildPlan(parseItem(byName(file)), EMPTY_DATA, BROAD).filters.gemSockets, { enabled: on, min: n, max: null }, file);
  }
});

test('único não identificado (texto sintético): raridade única e "não identificado" ligados', () => {
  const p = buildPlan(parseItem('Item Class: Gloves\nRarity: Unique\nTorn Gloves\n--------\nItem Level: 40\n--------\nUnidentified'), EMPTY_DATA, BROAD);
  assert.deepEqual([p.filters.rarity, p.filters.unidentified, p.filters.byBase, p.filters.ilvl.enabled], [{ enabled: true, value: 'unique' }, true, true, false]);
});

test('gemas: nível 21 e qualidade 20 ligados; 2 encaixes não', () => {
  const plan = buildPlan(parseItem(byName('gemas-emocoes-reliquias#1')), EMPTY_DATA, BROAD);
  assert.deepEqual([plan.gem, plan.baseType], ['Ball Lightning', null]);
  assert.deepEqual([plan.filters.gemLevel, plan.filters.quality.enabled, plan.filters.gemSockets.enabled], [{ enabled: true, min: 21, max: null }, true, false]);
  const sup = buildPlan(parseItem(byName('gemas-emocoes-reliquias#2')), EMPTY_DATA, BROAD);
  assert.deepEqual([sup.gem, sup.filters.gemLevel.enabled, sup.filters.quality.enabled], ['Shock Conduction', false, false]);
});

test('raridade do item já vem marcada: raro, mágico e normal (anel real; mágico e normal trocando a raridade)', () => {
  const ring = byName('items/breach-ring.txt');
  for (const [rarity, want] of [['Rare', 'rare'], ['Magic', 'magic'], ['Normal', 'normal']]) {
    const plan = buildPlan(parseItem(ring.replace('Rarity: Rare', 'Rarity: ' + rarity)), EMPTY_DATA, BROAD);
    assert.deepEqual(plan.filters.rarity, { enabled: true, value: want }, rarity);
  }
});

// No magic equipment was copied from the game yet: two mods of the real Breach Ring on a magic one.
const MAGIC_RING = 'Item Class: Rings\nRarity: Magic\nGentian Breach Ring of the Titan\n--------\nRequires: Level 59\n--------\nItem Level: 79\n--------\n{ Implicit Modifier }\nMaximum Quality is 50(40)%\n--------\n{ Prefix Modifier "Gentian" (Tier: 5) — Mana }\n+92(90-104) to maximum Mana\n{ Suffix Modifier "of the Titan" (Tier: 1) — Attribute }\n+31(31-33) to Strength';

test('item mágico (texto sintético): busca pela base com a raridade mágica marcada, como o normal', () => {
  const known = { ...EMPTY_DATA, hasType: (t) => t === 'Breach Ring' };
  const p = buildPlan(parseItem(MAGIC_RING), known, BROAD);
  assert.deepEqual([p.mode, p.filters.byBase, p.baseType, p.filters.rarity, p.canToggleBase], ['search', true, 'Breach Ring', { enabled: true, value: 'magic' }, true]);
  // Plain copy (no affix headers): the base is found inside the name; an unknown base keeps the category search.
  const plain = MAGIC_RING.replace(/\{ (Prefix|Suffix) Modifier[^}]*\}\n/g, '');
  assert.deepEqual([buildPlan(parseItem(plain), known, BROAD).baseType, buildPlan(parseItem(plain), known, BROAD).filters.byBase], ['Breach Ring', true]);
  assert.equal(buildPlan(parseItem(plain), EMPTY_DATA, BROAD).filters.byBase, false);
});

test('gemas de adaga com níveis do equipamento: busca o nível da própria gema (23 com +5 do equipamento = 18)', () => {
  for (const [file, gem, quality] of [
    ['items/gem-shroud-dagger.txt', 'Shroud', false],
    ['items/gem-viper-strike-dagger.txt', 'Viper Strike', true],
    ['items/gem-ethereal-knives-dagger.txt', 'Ethereal Knives', true],
  ]) {
    const plan = buildPlan(parseItem(byName(file)), EMPTY_DATA, BROAD);
    assert.deepEqual([plan.mode, plan.gem, plan.filters.gemLevel, plan.filters.quality.enabled], ['search', gem, { enabled: false, min: 18, max: null }, quality], file);
  }
});

test('applyRange: exato e amplo refazem só os mínimos; tábua (faixa fixa) não muda', () => {
  const plan = buildPlan(bow, EMPTY_DATA, BROAD);
  const exact = applyRange(plan, EXACT);
  checkRanges('arco exato', exact, EXACT);
  checkRanges('arco amplo', applyRange(exact, BROAD), BROAD);
  assert.notEqual(exact, plan, 'applyRange devolve um plano novo');
  const fixed = { ...plan, fixedRange: true };
  assert.equal(applyRange(fixed, EXACT), fixed);
  const opt = { ...plan, stats: [{ ...stat('x #', 3), option: 7 }] };
  assert.deepEqual(applyRange(opt, EXACT).stats[0], opt.stats[0]);
});

// ---------- with the trade lists: every real item ----------

const trade = loadTradeData();
if (!trade) {
  note('Sem as listas do trade salvas pelo app (price-data): parte com o site pulada (abra uma checagem de preço e rode de novo).');
  done();
} else {
  const data = await makePriceData(trade.en);
  const translate = await ptTranslator(trade);
  const read = (n) => {
    const f = fixtures.find((x) => x.name === n);
    return parseItem(f.lang === 'pt' ? translate(f.text) : f.text);
  };
  const usable = fixtures.filter((f) => f.lang === 'en' || translate);
  if (!translate) note('Sem trade-data-pt.json: itens em português pulados.');
  const plans = new Map();
  for (const f of usable) for (const range of [EXACT, BROAD]) for (const preset of ['pseudo', 'base']) plans.set(`${f.name}|${range}|${preset}`, buildPlan(read(f.name), data, range, preset));
  const plan = (n, range = BROAD, preset = 'pseudo') => {
    const key = `${n}|${range}|${preset}`;
    if (!plans.has(key)) fixtureText(fixtures, n); // throws SkipLocal when the local fixture is missing
    return plans.get(key);
  };

  for (const f of usable) {
    test(`${f.name}: filtros criados nos 4 modos (exato/amplo x pseudo/base) com faixas válidas`, () => {
      for (const range of [EXACT, BROAD]) {
        for (const preset of ['pseudo', 'base']) {
          const p = plan(f.name, range, preset);
          assert.ok(['search', 'bulk', 'unsupported'].includes(p.mode));
          checkRanges(`${f.name} ${range}/${preset}`, p, range);
          for (const s of p.stats) {
            if (s.kind === 'stat') assert.match(s.tradeId, /^(pseudo|explicit|implicit|fractured|crafted|enchant|rune|desecrated|sanctum|skill)\.\S+$/, s.text);
            if (s.alt) assert.notEqual(s.alt, s.tradeId);
            if (s.enabled) assert.ok(!s.hidden, `${s.text}: ligado mas oculto`);
          }
          if (preset === 'base' && !p.canBase) assert.equal(p.preset, 'pseudo');
          const back = applyRange(p, range === EXACT ? BROAD : EXACT);
          checkRanges(`${f.name} ${preset} trocado`, back, range === EXACT ? BROAD : EXACT);
        }
      }
    });
    // Same stat from two mods is summed like EE2 (itens-pt#13: 106% + 36% increased Evasion Rating).
    test(`${f.name}: sem filtros repetidos (mesmo id do site)`, () => {
      const p = plan(f.name);
      const ids = p.stats.filter((s) => s.tradeId).map((s) => s.tradeId);
      assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
    });
  }

  test('anel raro: pseudo de mana (92 + 24 Int x2) e atributos; preset base liga implícito e afixo vazio', () => {
    const p = plan('items/breach-ring.txt');
    const ids = p.stats.filter((s) => s.tag === 'pseudo').map((s) => [s.tradeId, s.value]);
    assert.deepEqual(ids, [
      ['pseudo.pseudo_total_mana', 140],
      ['pseudo.pseudo_total_strength', 31],
      ['pseudo.pseudo_total_intelligence', 24],
      ['pseudo.pseudo_number_of_empty_prefix_mods', 1],
    ]);
    assert.deepEqual(p.unmatched, []);
    assert.equal(p.canBase, true);
    const b = plan('items/breach-ring.txt', BROAD, 'base');
    assert.deepEqual([b.preset, b.filters.byBase, b.filters.ilvl, b.filters.rarity, b.filters.noFractured], ['base', true, { enabled: true, min: 79, max: null }, { enabled: true, value: 'nonunique' }, true]);
    // Like EE2: a rare with 5 mods keeps them; only tier 1-2 checked (of the Titan T1, of Euphoria T2).
    assert.deepEqual(b.stats.filter((s) => s.enabled).map((s) => s.tradeId), ['implicit.stat_275498888', 'explicit.stat_4080418644', 'explicit.stat_789117908', 'pseudo.pseudo_number_of_empty_prefix_mods']);
    assert.ok(b.stats.filter((s) => s.tag === 'explicit').every((s) => !s.hidden), 'raro com 5 mods: explícitos visíveis no preset base');
  });

  test('arco: fraturado/profanado/criado com o id normal como alternativa; preset base recusado (qualidade 20)', () => {
    const p = plan('items/obliterator-bow.txt');
    const by = (t) => p.stats.find((s) => s.text === t);
    assert.deepEqual([by('179% increased Physical Damage').origin, by('179% increased Physical Damage').alt, by('179% increased Physical Damage').anyOrigin], ['fractured', 'explicit.stat_1509134228', true]);
    assert.equal(by('+24% to Critical Damage Bonus').origin, 'desecrated');
    assert.equal(by('+2 to Level of all Attack Skills').origin, 'crafted');
    assert.equal(by('50% reduced Projectile Range').value, -50);
    assert.equal(by('Bow Attacks fire an additional Arrow').value, 1);
    assert.equal(by('Adds 96 to 151 Fire Damage').value, 123.5);
    assert.deepEqual(p.unmatched, []);
    assert.equal(p.canBase, false);
    assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => s.propKey), ['dps', 'edps']);
  });

  test('amplo em item raro: +5 de nível continua 5, e a soma para na soma dos mínimos', () => {
    const text = ['Item Class: Boots', 'Rarity: Rare', 'Test Boots', 'Mail Sabatons', '--------', 'Item Level: 82', '--------', '{ Prefix Modifier "Cheetah\'s" (Tier: 2) — Speed }', '30% increased Movement Speed', '{ Suffix Modifier "of the Polar Bear" (Tier: 3) — Elemental, Cold, Resistance }', '+31(31-35)% to Cold Resistance', '{ Suffix Modifier "of the Drake" (Tier: 4) — Elemental, Fire, Resistance }', '+30(26-30)% to Fire Resistance', '{ Suffix Modifier "of Test" (Tier: 1) — Gem }', '+5 to Level of all Projectile Skills'].join('\n');
    const mins = (p) => Object.fromEntries(p.stats.filter((s) => s.kind === 'stat').map((s) => [s.text, s.min]));
    const broad = buildPlan(parseItem(text), data, BROAD);
    const m = mins(broad);
    assert.equal(m['+5 to Level of all Projectile Skills'], 5);
    assert.equal(m['30% increased Movement Speed'], 30);
    assert.equal(m['+31% to Cold Resistance'], 31);
    assert.equal(m['+30% to Fire Resistance'], 27);
    assert.equal(m['+61% total Elemental Resistance'], 57);
    assert.deepEqual(mins(applyRange(buildPlan(parseItem(text), data, EXACT), BROAD)), m, 'trocar exato/amplo usa a mesma regra');
  });

  test('Headhunter: vida total ligada, pela faixa das rolagens; os mods (mais de 3) ficam desligados como no EE2', () => {
    const p = plan('items/headhunter.txt');
    assert.deepEqual(p.unique, { name: 'Headhunter', type: 'Heavy Belt' });
    assert.equal(p.category, null);
    // 55 life + 34 strength x 2 = 123, out of 80 to 140: 10% of the spread below.
    assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => [s.tradeId, s.value, s.lo, s.hi, s.min]), [['pseudo.pseudo_total_life', 123, 80, 140, 117]]);
    assert.deepEqual(p.stats.filter((s) => s.hidden).map((s) => s.text), ['+34 to Strength', '+55 to maximum Life']);
    assert.equal(applyRange(p, EXACT).stats.find((s) => s.enabled).min, 123);
    assert.deepEqual(plan('items/headhunter.txt', BROAD, 'base').preset, 'pseudo');
  });

  test('Mageblood: "Legacy of X(...) — Unscalable Value" acha o legado certo e o efeito por duplicata tem valor (como no EE2)', () => {
    const p = plan('items/mageblood.txt');
    assert.deepEqual(p.unmatched, []);
    const legacies = p.stats.filter((s) => s.tradeId?.startsWith('explicit.stat_264262054|'));
    assert.deepEqual(legacies.map((s) => s.text), ['Legacy of Gold', 'Legacy of Silver', 'Legacy of Quicksilver', 'Legacy of Jade']);
    assert.ok(legacies.every((s) => s.value === null));
    const effect = p.stats.find((s) => /^All Mage's Legacies/.test(s.text));
    assert.equal(effect?.value, 39);
  });

  test('Trarthan Cannon busca pela base; besta comum tira os canhões do resultado (EE2)', () => {
    const cannon = plan('items/trarthan-cannon.txt');
    assert.deepEqual([cannon.filters.byBase, cannon.baseType], [true, 'Trarthan Cannon']);
    const text = byName('items/trarthan-cannon.txt').replace('Trarthan Cannon', 'Engraved Crossbow').replace(/\{ Implicit Modifier \}\n[^\n]+\n/g, '');
    const crossbow = buildPlan(parseItem(text), data, BROAD);
    const search = (p, simple) => {
      const q = buildSearchQuery(p, 'online', undefined, simple);
      checkQuery('besta', q, simple, p);
      return [q.query.type, q.query.stats.filter((g) => g.type === 'not').flatMap((g) => g.filters.map((x) => x.id))];
    };
    for (const simple of [false, true]) {
      assert.deepEqual(search(cannon, simple), ['Trarthan Cannon', []]);
      assert.deepEqual(search(crossbow, simple), [undefined, ['implicit.stat_3663551379']]);
    }
    assert.deepEqual(search({ ...crossbow, filters: { ...crossbow.filters, byBase: true } }, false), ['Engraved Crossbow', []], 'a base já deixa os canhões de fora');
  });

  test('gema Lineage fora da lista de troca: busca comum com vendedores online (inglês e português)', () => {
    const text = byName('items/gem-lineage-romiras-requital.txt');
    const ptText = text.replace('Item Class: Support Gems', 'Classe do Item: Gemas de Reforço').replace('Rarity: Gem', 'Raridade: Gema').replace("Romira's Requital", 'Retribuição de Romira').replace('Support, Lineage, Minion', 'Reforço, Origem, Lacaio');
    for (const raw of [text, translate(ptText)]) {
      const p = buildPlan(parseItem(raw), data, BROAD);
      assert.deepEqual([p.mode, p.gem, p.listing], ['search', "Romira's Requital", 'online']);
    }
    const inList = Object.assign(Object.create(data), { currency: () => ({ id: 'romiras-requital', text: "Romira's Requital", image: '', group: 'LineageSupportGems' }) });
    assert.equal(buildPlan(parseItem(text), inList, BROAD).mode, 'bulk', 'se voltar para a lista do site, vai para a troca');
    assert.equal(buildPlan(parseItem(byName('items/gem-shroud-dagger.txt')), data, BROAD).listing, undefined);
  });

  test('custo de Tribute (Freedom of Faith) e dano de golpe bloqueado: quanto menor, melhor', () => {
    const cost = plan('items/freedom-of-faith-tribute-cost.txt').stats.find((s) => /increased Tribute/.test(s.text));
    assert.deepEqual([cost.tradeId, cost.value, cost.min, cost.max], ['explicit.stat_1228222525', 13, null, 13]);
    assert.equal(lowerIsBetter('explicit.stat_3694078435'), true);
  });

  test('Mageblood: os legados entram ligados, e o repetido pede as duas cópias (exato e amplo)', () => {
    const text = byName('items/mageblood.txt').replace('Legacy of Jade', 'Legacy of Silver');
    const p = buildPlan(parseItem(text), data, BROAD);
    const on = (x) => x.stats.filter((s) => s.enabled).map((s) => [s.text, s.min]);
    const want = [['Legacy of Gold', null], ['Legacy of Silver', 2], ['Legacy of Quicksilver', null]];
    assert.deepEqual(on(p), want);
    assert.deepEqual(on(applyRange(p, EXACT)), want);
    assert.deepEqual(on(applyRange(applyRange(p, EXACT), BROAD)), want);
    const sent = buildSearchQuery(p, 'online').query.stats[0].filters.filter((x) => !x.disabled);
    assert.deepEqual(sent.map((x) => x.value), [{}, { min: 2 }, {}]);
    assert.equal(on(plan('items/mageblood.txt')).length, 4);
  });

  test('faixa dos únicos como no EE2: % da faixa do roll, nunca abaixo do mínimo; exato = valor; cargas exatas', () => {
    const by = (p, t) => p.stats.find((s) => s.text === t).min;
    const broad = plan('items/headhunter.txt');
    // Life 55 (40-60): 55 - 10% of 20 = 53; Stun Threshold 21 (20-30): 21 - 1 = 20; charm slots exact.
    assert.deepEqual([by(broad, '+55 to maximum Life'), by(broad, '21% increased Stun Threshold'), by(broad, 'Has 2 Charm Slots')], [53, 20, 2]);
    assert.equal(by(plan('items/headhunter.txt', EXACT), '+55 to maximum Life'), 55);
    assert.equal(by(applyRange(plan('items/headhunter.txt', EXACT), BROAD), '+55 to maximum Life'), 53, 'trocar exato/amplo usa a mesma regra');
    // Variations of the real text: perfect roll searched exactly; a roll near the bottom stops at the minimum.
    const hh = byName('items/headhunter.txt');
    assert.equal(by(buildPlan(parseItem(hh.replace('+55(40-60)', '+60(40-60)')), data, BROAD), '+60 to maximum Life'), 60);
    assert.equal(by(buildPlan(parseItem(hh.replace('+55(40-60)', '+41(40-60)')), data, BROAD), '+41 to maximum Life'), 40);
  });

  // "2(1)%" is an old roll above today's value: like EE2 (legacy roll), it widens the range and counts as variable.
  test('únicos com defesa ou DPS que varia: a propriedade entra na busca no lugar do mod, como no EE2', () => {
    const on = (n) => plan(n).stats.filter((s) => s.enabled).map((s) => [s.propKey ?? s.key, s.min]);
    assert.deepEqual(on('items/brain-rattler-fixed-part.txt'), [['dps', 124], ['edps', 70]]);
    // 35 physical at quality 20 = 42, x 1.27, plus the elemental part.
    assert.equal(plan('items/brain-rattler-fixed-part.txt').stats.find((s) => s.propKey === 'dps').value.toFixed(1), '125.1');
    assert.deepEqual(on('items/knight-errant.txt'), [['ar', 43], ['ev', 33], ['# to stun and ailment threshold', 31]]);
    const boots = plan('items/knight-errant.txt');
    assert.ok(boots.stats.find((s) => /^71% increased Armour/.test(s.text)).hidden, 'já está na armadura');
    assert.equal(boots.simQuality, 20);
    const q = buildSearchQuery(boots, 'online').query;
    assert.equal(q.name, 'The Knight-errant');
    assert.deepEqual(q.filters.equipment_filters.filters, { ar: { min: 43 }, ev: { min: 33 } });
    assert.equal(plan('items/morior-invictus-legacy-roll.txt').simQuality, null, 'corrompido não muda mais');
  });

  test('Pilar (DPS que só varia pela corrupção): DPS e corrupção ligados', () => {
    const p = plan('items/pillar-of-the-caged-god.txt');
    assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => s.propKey ?? s.tag), ['dps', 'edps', 'enchant']);
    assert.deepEqual(p.stats.filter((s) => /per 10 (Dexterity|Intelligence)/.test(s.text)).map((s) => [s.lo, s.hi, s.min]), [[1, 2, 2], [1, 2, 2]]);
  });

  test('relíquias como no EE2: mods exatos (mesmo no amplo) e nível do item ligado até 80', () => {
    for (const n of ['gemas-emocoes-reliquias#9', 'gemas-emocoes-reliquias#10', 'gemas-emocoes-reliquias#11']) {
      const p = plan(n, BROAD);
      assert.ok(p.stats.filter((s) => s.kind === 'stat').every((s) => s.enabled && s.min === s.value), n);
      assert.equal(p.filters.ilvl.enabled, true, n);
      assert.ok(applyRange(p, BROAD).stats.every((s) => s.min === s.value), n);
    }
    const high = buildPlan(parseItem(byName('gemas-emocoes-reliquias#9').replace('Item Level: 62', 'Item Level: 84')), data, BROAD);
    assert.deepEqual(high.filters.ilvl, { enabled: true, min: 80, max: null });
  });

  test('preset base como no EE2: mod criado não encerra o item; profanado e criado começam desmarcados', () => {
    const b = buildPlan(parseItem(byName('items/obliterator-bow.txt').replace('Quality: +20%', 'Quality: +19%')), data, BROAD, 'base');
    assert.deepEqual([b.canBase, b.preset], [true, 'base']);
    const by = (t) => b.stats.find((s) => s.text === t);
    assert.deepEqual([by('+24% to Critical Damage Bonus').enabled, by('+2 to Level of all Attack Skills').enabled], [false, false]);
  });

  test('item mágico (texto sintético): pela base, raridade mágica, mods dele marcados e visíveis, sem pseudo', () => {
    const p = buildPlan(parseItem(MAGIC_RING), data, BROAD);
    assert.deepEqual([p.filters.byBase, p.baseType, p.filters.rarity], [true, 'Breach Ring', { enabled: true, value: 'magic' }]);
    assert.ok(!p.stats.some((s) => s.tag === 'pseudo' && s.enabled), 'sem pseudo ligado');
    const mods = p.stats.filter((s) => s.tag === 'explicit');
    assert.deepEqual(mods.map((s) => [s.text, s.enabled, !!s.hidden]), [['+92 to maximum Mana', true, false], ['+31 to Strength', true, false]]);
    assert.equal(p.stats.find((s) => s.tag === 'implicit').enabled, false, 'implícito vem com a base');
    const b = buildPlan(parseItem(MAGIC_RING), data, BROAD, 'base');
    assert.deepEqual([b.preset, b.filters.byBase, b.filters.rarity], ['base', true, { enabled: true, value: 'magic' }]);
    assert.deepEqual(b.stats.filter((s) => s.tag === 'explicit').map((s) => s.enabled), [false, true], 'preset base: só tier 1-2');
  });

  test('pedra-guia com 8 mods (EE2): "# Modifiers" ligado com mínimo 8; com 4 mods não aparece', () => {
    const blocks = fs.readFileSync(new URL('./fixtures/waystones-en.txt', import.meta.url), 'utf8').split(/^=====\r?$/m).map((t) => t.trim()).filter(Boolean);
    const eight = buildPlan(parseItem(blocks.find((t) => t.includes('Tranquil Progression'))), data, BROAD);
    assert.deepEqual(eight.stats.filter((s) => s.tradeId === 'pseudo.pseudo_number_of_affix_mods').map((s) => [s.enabled, s.min, s.max, !!s.hidden]), [[true, 8, null, false]]);
    assert.deepEqual(applyRange(eight, BROAD).stats.find((s) => s.tradeId === 'pseudo.pseudo_number_of_affix_mods').min, 8, 'contagem fica exata');
    const four = buildPlan(parseItem(blocks.find((t) => t.includes('Stained Charge'))), data, BROAD);
    assert.ok(!four.stats.some((s) => s.tradeId === 'pseudo.pseudo_number_of_affix_mods'));
  });

  test('preset base como no EE2: faixa de no máximo 2% mesmo no amplo', () => {
    const b = plan('items/breach-ring.txt', BROAD, 'base');
    assert.equal(b.maxRange, 2);
    const mana = b.stats.find((s) => s.text === '+92 to maximum Mana');
    assert.equal(mana.min, 90);
    assert.equal(applyRange(b, BROAD).stats.find((s) => s.text === '+92 to maximum Mana').min, 90);
    assert.equal(b.stats.find((s) => s.tradeId === 'pseudo.pseudo_number_of_empty_prefix_mods').min, 1, 'contagem fica exata');
  });

  // No flask, charm or anointed jewellery was copied from the game yet: the texts below are synthetic.
  const FLASK = 'Item Class: Life Flasks\nRarity: Magic\nConcentrated Ultimate Life Flask of the Surgeon\n--------\nQuality: +20% (augmented)\nRecovers 1800 Life over 3 Seconds\n--------\nRequires: Level 60\n--------\nItem Level: 81\n--------\n{ Prefix Modifier "Concentrated" (Tier: 1) }\n25(21-25)% reduced Charges per use\n{ Suffix Modifier "of the Surgeon" (Tier: 4) }\nGains 0.12(0.1-0.15) Charges per Second';
  const CHARM = 'Item Class: Charms\nRarity: Magic\nThawing Charm of the Hare\n--------\nLasts 3 Seconds\n--------\nRequires: Level 15\n--------\nItem Level: 66\n--------\n{ Implicit Modifier }\nUsed when you become Frozen\n--------\n{ Suffix Modifier "of the Hare" (Tier: 1) }\n20(16-20)% increased Charges gained';

  test('frasco (texto sintético): pela base, mods de tier 1-2 ligados, nível do item desligado, faixa até 2%', () => {
    const p = buildPlan(parseItem(FLASK), data, BROAD);
    assert.deepEqual([p.filters.byBase, p.baseType, p.filters.ilvl.enabled, p.maxRange], [true, 'Ultimate Life Flask', false, 2]);
    assert.deepEqual(p.stats.filter((s) => s.kind === 'stat').map((s) => [s.tier, s.enabled]), [[1, true], [4, false]]);
  });

  test('charm (texto sintético): pela base, mods desligados, nível do item desligado', () => {
    const p = buildPlan(parseItem(CHARM), data, BROAD);
    assert.deepEqual([p.filters.byBase, p.baseType, p.filters.ilvl.enabled], [true, 'Thawing Charm', false]);
    assert.ok(p.stats.length && p.stats.every((s) => !s.enabled));
  });

  test('anoint no anel (linha sintética no anel real): barato desligado e oculto; Isolation/Ferocity/Contempt ligado; corrompido não muda', () => {
    const anointed = (name, extra = '') => buildPlan(parseItem(byName('items/breach-ring.txt').replace('--------\n{ Implicit', `--------\nAllocates ${name} (enchant)\n--------\n{ Implicit`) + extra), data, BROAD);
    const a = (p) => p.stats.find((s) => /^Allocates/.test(s.text));
    assert.deepEqual([a(anointed('Grit')).enabled, a(anointed('Grit')).hidden], [false, true]);
    assert.deepEqual([a(anointed('Sniper')).enabled, !!a(anointed('Sniper')).hidden], [true, false]);
    assert.ok(!a(anointed('Grit', '\n--------\nCorrupted')).hidden, 'item que não muda mais: anoint fica visível');
  });

  test('item normal e não identificado: nível do item ligado com o teto da classe (EE2); tábua não', () => {
    const normal = buildPlan(parseItem(byName('items/breach-ring.txt').replace('Rarity: Rare\nGolem Finger\nBreach Ring', 'Rarity: Normal\nBreach Ring').replace(/--------\n\{ Prefix[\s\S]*$/, '')), data, BROAD);
    assert.deepEqual(normal.filters.ilvl, { enabled: true, min: 79, max: null });
    assert.deepEqual(plan('items/cryptic-helm-unidentified-tier.txt').filters.ilvl, { enabled: true, min: 71, max: null });
    assert.equal(plan('EXEMPLOS_ITENS#1').filters.ilvl.enabled, false);
  });

  test('Pillar: melhoria de corrupção ligada e marcada como corrompida', () => {
    const p = plan('items/pillar-of-the-caged-god.txt');
    const en = p.stats.find((s) => s.tag === 'enchant');
    assert.deepEqual([en.origin, en.enabled, en.value], ['corrupted', true, 24.5]);
    assert.deepEqual(p.unmatched, []);
  });

  test('emoções, Orbe do Caos e gemas brutas em português: troca em massa (bulk) com o id certo', () => {
    const want = {
      'gemas-emocoes-reliquias#5': 'liquid-despair',
      'gemas-emocoes-reliquias#6': 'potent-liquid-contempt',
      'gemas-emocoes-reliquias#7': 'diluted-liquid-greed',
      'gemas-emocoes-reliquias#8': 'ancient-potent-liquid-ferocity',
      'itens-pt#6': 'chaos',
    };
    if (translate) Object.assign(want, { 'gemas-emocoes-reliquias#14': 'uncut-support-gem-5', 'gemas-emocoes-reliquias#17': 'liquid-despair', 'gemas-emocoes-reliquias#18': 'ancient-concentrated-liquid-isolation' });
    for (const [n, id] of Object.entries(want)) {
      if (!plans.has(`${n}|${BROAD}|pseudo`)) continue;
      const p = plan(n);
      assert.deepEqual([p.mode, p.bulk?.id], ['bulk', id], n);
      assert.ok(p.bulk.stack >= 1);
    }
    assert.equal(plan('gemas-emocoes-reliquias#5').bulk.stack, 30);
  });

  // The game writes the level in the name ("Uncut Spirit Gem (Level 18)").
  test('gemas brutas em inglês: troca em massa (bulk) no nível certo', () => {
    for (const [n, id] of [
      ['gemas-emocoes-reliquias#3', 'uncut-spirit-gem-18'],
      ['gemas-emocoes-reliquias#4', 'uncut-skill-gem-17'],
      ['gemas-emocoes-reliquias#12', 'uncut-support-gem-5'],
    ]) {
      const p = plan(n);
      assert.deepEqual([p.mode, p.bulk?.id, p.gem], ['bulk', id, null], n);
    }
  });

  // The site lists relic mods under "sanctum" (same as EE2).
  test('relíquias: mods reconhecidos (grupo sanctum do site)', () => {
    const p = plan('gemas-emocoes-reliquias#9');
    assert.deepEqual(p.unmatched, []);
    assert.deepEqual(p.stats.filter((s) => s.kind === 'stat').map((s) => s.tradeId).sort(), ['sanctum.stat_2287831219', 'sanctum.stat_3226329527']);
  });

  test('relíquia mágica: sem preset base e sem afixo vazio (está cheia)', () => {
    const p = plan('gemas-emocoes-reliquias#10', BROAD, 'base');
    assert.deepEqual([p.canBase, p.preset, p.category], [false, 'pseudo', 'sanctum.relic']);
    assert.ok(!p.stats.some((s) => /Empty/.test(s.text)));
  });

  test('tábua normal (inglês): busca pela base, raridade normal, usos como pseudo ligado e o implícito desligado (EE2)', () => {
    const p = plan('EXEMPLOS_ITENS#1');
    assert.deepEqual([p.mode, p.filters.byBase, p.baseType, p.filters.rarity, p.fixedRange], ['search', true, 'Delirium Tablet', { enabled: true, value: 'normal' }, true]);
    assert.deepEqual(p.stats.map((s) => [s.tradeId, s.min, s.enabled, !!s.hidden]), [['pseudo.pseudo_number_of_uses_remaining', 10, true, false], ['implicit.stat_3879011313', 10, false, false]]);
  });

  test('tábua rara (inglês): pela base, implícito mantido e desligado, mods ligados', () => {
    const p = plan('EXEMPLOS_ITENS#2');
    assert.deepEqual([p.filters.byBase, p.baseType], [true, 'Irradiated Tablet']);
    assert.deepEqual(p.stats.filter((s) => s.tag === 'implicit').map((s) => [s.tradeId, s.enabled]), [['implicit.stat_4041853756', false]]);
    assert.ok(p.stats.filter((s) => s.tag === 'explicit').every((s) => s.enabled));
  });

  // Tablet implicits ("Adds a Mirror of Delirium to a Map") come with the base and must not go to debug.log.
  test('tábuas: o implícito do tipo da tábua não vira linha não reconhecida', () => {
    for (const n of ['EXEMPLOS_ITENS#1', ...(translate ? ['EXEMPLOS_ITENS#2', 'itens-pt#7'] : [])]) assert.deepEqual(plan(n).unmatched, [], n);
  });

  if (translate) {
    test('tábua rara (português): todos os mods ligados com a faixa fixa', () => {
      for (const range of [EXACT, BROAD]) {
        const p = plan('itens-pt#7', range);
        const mods = p.stats.filter((s) => s.tag === 'explicit');
        assert.equal(mods.length, 5);
        assert.ok(mods.every((s) => s.enabled && (s.value === null || s.min === s.value)));
        assert.ok(!p.stats.some((s) => /Empowers/.test(s.text)));
      }
    });

    test('pedra-guia: propriedades do mapa todas desligadas (EE2), mods ocultos', () => {
      const p = plan('itens-pt#2');
      assert.equal(p.isWaystone, true);
      assert.deepEqual(p.stats.filter((s) => s.kind === 'map').map((s) => [s.propKey, s.value, s.enabled]), [
        ['map_iir', 15, false],
        ['map_packsize', 16, false],
        ['map_rare_monsters', 36, false],
        ['map_magic_monsters', 13, false],
        ['map_bonus', 75, false],
      ]);
      assert.ok(p.stats.filter((s) => s.kind === 'stat').every((s) => s.hidden && !s.enabled));
      assert.deepEqual(mapFilters(read('itens-pt#2'), EXACT).map((s) => s.min), [15, 16, 36, 13, 75]);
    });

    // The game text has the tier only in the base ("Waystone (Tier 16)").
    test('pedra-guia T16: tier mínimo e máximo 16 (EE2)', () => {
      const p = plan('itens-pt#2');
      assert.deepEqual(p.filters.tier, { enabled: true, min: 16, max: 16 });
      assert.equal(p.title, 'Waystone (Tier 16)');
    });

    test('botas (português): pseudo de resistência e movimento e as duas defesas (EE2) ligados; mods somados ocultos', () => {
      const p = plan('itens-pt#1');
      assert.deepEqual(p.stats.filter((s) => s.kind === 'prop' && s.enabled).map((s) => s.propKey), ['ar', 'ev']);
      const on = p.stats.filter((s) => s.enabled && s.kind !== 'prop').map((s) => [s.tradeId, s.value]);
      assert.deepEqual(on, [
        ['pseudo.pseudo_total_elemental_resistance', 38],
        ['pseudo.pseudo_increased_movement_speed', 35],
      ]);
      assert.ok(p.stats.find((s) => s.text === '+38% to Fire Resistance').hidden);
      assert.deepEqual(p.unmatched, []);
    });

    test('peitoral corrompido: resistências 41 + 39 = 80; preset base recusado (corrompido)', () => {
      const p = plan('itens-pt#13');
      assert.equal(p.stats.find((s) => s.tradeId === 'pseudo.pseudo_total_elemental_resistance').value, 80);
      assert.equal(p.canBase, false);
      assert.equal(p.stats.find((s) => s.propKey === 'es'), undefined);
      assert.equal(p.stats.find((s) => s.propKey === 'ev').value, 3273);
    });

    test('Chama Sagrada (corrompida duas vezes): nenhum mod ligado, preço pelo tipo', () => {
      const p = plan('itens-pt#5');
      assert.equal(p.statsIgnored, true);
      assert.ok(p.stats.filter((s) => s.kind === 'stat').every((s) => !s.enabled));
    });

    test('Vocação do Caça-runas: com 2 mods visíveis sem faixa, os dois ligados; runas não', () => {
      const p = plan('itens-pt#4');
      assert.deepEqual(p.stats.filter((s) => s.enabled).map((s) => s.tradeId), ['explicit.stat_326412910', 'explicit.stat_704409219']);
      assert.ok(p.stats.filter((s) => s.tag === 'rune').every((s) => !s.enabled));
    });

    // Covers the singular rune "Ataques com arco disparam 1 flecha adicional" and the "Concede Habilidade" lines.
    test('mesmo item nos dois idiomas: os mesmos ids do site (arco e Headhunter)', () => {
      for (const [a, b] of [
        ['itens-pt#12', 'items/headhunter.txt'],
        ['itens-pt#10', 'items/obliterator-bow.txt'],
      ]) {
        const ids = (n) => plan(n).stats.map((s) => s.tradeId).filter(Boolean).sort();
        assert.deepEqual(ids(a), ids(b), a);
        assert.deepEqual(plan(a).unmatched, [], a);
      }
      assert.deepEqual([...plan('itens-pt#4').unmatched, ...plan('itens-pt#5').unmatched], []);
    });

    // itens-pt-21-12: copied on the Portuguese client (21/12/2026).
    test('itens PT de 21/12: todos os mods acham id do site (tábua com ouro, Pragmatismo, moeda, pedras)', () => {
      for (const f of usable.filter((x) => x.name.startsWith('itens-pt-21-12#'))) assert.deepEqual(plan(f.name).unmatched, [], f.name);
      assert.ok(plan('itens-pt-21-12#10').stats.some((s) => s.tradeId === 'explicit.stat_554899692' && s.value === 3), 'Pragmatismo: +3 espaços de patuá');
      assert.ok(plan('itens-pt-21-12#6').stats.some((s) => s.tradeId === 'explicit.stat_1276056105' && s.value === 32), 'tábua: ouro no mapa');
    });

    test('arco PT com "Sufixo Profanado": pseudo de mod não revelado; único PT com "reduzida" negativo', () => {
      assert.ok(plan('itens-pt-21-12#1').stats.some((s) => s.tradeId === 'pseudo.pseudo_number_of_unrevealed_mods' && s.value === 1));
      const aspd = plan('itens-pt-21-12#4').stats.find((s) => s.tradeId === 'explicit.stat_681332047');
      assert.deepEqual([aspd?.value, aspd?.text], [-10, '10% reduced Attack Speed']);
    });

    test('mágicos PT: espada pela base do trade e moeda de Prospero pelo tipo', () => {
      assert.equal(buildSearchQuery(plan('itens-pt-21-12#11'), 'online').query.type, 'Ornate Longsword');
      assert.equal(buildSearchQuery(plan('itens-pt-21-12#12'), 'online').query.type, "Prospero's Coin");
    });
  }

  test('variações quebradas dos itens reais: plano criado sem erro e com faixas válidas', () => {
    for (const f of usable) {
      const text = f.lang === 'pt' ? translate(f.text) : f.text;
      const lines = text.split('\n');
      const variants = [text.replace(/\n/g, '\n\n'), lines.slice(0, Math.ceil(lines.length / 2)).join('\n'), text + '\nTotally Unknown Line 99', text.replace(/\d/g, '9'), text.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, '')];
      for (const [i, v] of variants.entries()) {
        const it = parseItem(v);
        if (!it) continue;
        for (const range of [EXACT, BROAD]) checkRanges(`${f.name} variação ${i}`, buildPlan(it, data, range), range);
      }
    }
  });

  // No real text with these mods yet: lines built from the exact wording of the saved trade stats.
  test('sintético: mods de várias linhas do site viram um filtro só (EE2 linesToStatStrings)', () => {
    const head = 'Item Class: Body Armours\nRarity: Unique\nTest Unique\nVaal Cuirass\n--------\nItem Level: 80\n--------\n';
    const mods = [
      ['Alternating every 5 seconds:', '30(20-40)% increased Armour', '25(20-40)% increased Evasion Rating'],
      ['Allies in your Presence gain added Attack Damage equal', "to 12(10-15)% of your main hand Weapon's damage"],
      ['40(30-50)% increased Rarity of Items found', 'Your other Modifiers to Rarity of Items found do not apply'],
      ['10(8-12)% chance to gain Onslaught for 3 seconds when you kill an', 'enemy affected by Abyssal Wasting'],
      ['+20(15-25) to Strength'],
    ];
    const adv = parseItem(head + mods.map((m) => '{ Unique Modifier }\n' + m.join('\n')).join('\n'));
    const { stats, unmatched } = createStatFilters(adv, data, BROAD, false);
    assert.deepEqual(unmatched, []);
    assert.deepEqual(stats.map((s) => [s.tradeId, s.value]), [
      ['explicit.stat_3686924792', 27.5],
      ['explicit.stat_3868419741', 12],
      ['explicit.stat_1602191394', 40],
      ['explicit.stat_3451259830', 10],
      ['explicit.stat_4080418644', 20],
    ]);
    const alt = stats[0];
    assert.deepEqual([alt.lo, alt.hi, alt.text.split('\n').length], [20, 40, 3]);
    // Plain Ctrl+C text: one mod per line, joined while the kind is the same (a section with a line without numbers is still not read there).
    const plain = parseItem(head + [...mods[0], ...mods[4]].map((l) => l.replace(/\(\d+-\d+\)/, '')).join('\n'));
    assert.deepEqual(createStatFilters(plain, data, BROAD, false).stats.map((s) => s.tradeId), ['explicit.stat_3686924792', 'explicit.stat_4080418644']);
    // Lines of different mods are never joined in the advanced text.
    const split = parseItem(head + '{ Unique Modifier }\nAlternating every 5 seconds:\n{ Unique Modifier }\n30(20-40)% increased Armour\n25(20-40)% increased Evasion Rating');
    assert.notDeepEqual(createStatFilters(split, data, BROAD, false).stats.map((s) => s.tradeId), ['explicit.stat_3686924792']);
  });


  test('Ventor\'s Gamble (Discord 16/12): as 3 resistências com faixa -40 a +40 são reconhecidas', () => {
    for (const n of ['ventors-gamble-foil-reduced.txt', 'ventors-gamble-zero-life.txt', 'ventors-gamble-foil.txt']) {
      const { stats, unmatched } = createStatFilters(read('items/' + n), data, BROAD, false);
      assert.deepEqual(unmatched, [], n);
      const res = stats.filter((s) => /Resistance/.test(s.text));
      assert.equal(res.length, 3, n);
      assert.ok(res.every((s) => s.lo === -40 && s.hi === 40), n);
    }
  });

  test('textos reais de 14/12: Barya, Ultimatum, Kulemak, Knight-errant, frasco, charm, moeda e escudo não identificado', () => {
    const q = (n) => buildSearchQuery(buildPlan(read('items/' + n), data, BROAD), 'online').query;
    assert.deepEqual(q('djinn-barya.txt').filters.misc_filters.filters.area_level, { min: 1, max: 36 });
    assert.deepEqual(q('inscribed-ultimatum.txt').filters.misc_filters.filters.area_level, { min: 60, max: 72 });
    const kul = buildPlan(read('items/grip-of-kulemak.txt'), data, BROAD);
    assert.equal(kul.stats.filter((s) => s.enabled).length, 0, 'Kulemak: 4 mods com faixa (uma ao contrário, 30-20) = todos desligados');
    assert.ok(kul.stats.find((s) => /Presence Area/.test(s.text)).ranged);
    const ke = buildPlan(read('items/knight-errant.txt'), data, BROAD);
    assert.ok(!ke.unmatched.length && ke.stats.some((s) => /^Alternating every 5 seconds/.test(s.text)), 'Alternating de várias linhas casa');
    assert.equal(q('flask-life-magic.txt').type, 'Ultimate Life Flask');
    assert.equal(q('charm-thawing-magic.txt').type, 'Thawing Charm');
    const coin = buildPlan(read('items/prosperos-coin-watch-how.txt'), data, BROAD);
    assert.ok(!coin.unmatched.length && coin.stats.filter((s) => s.enabled).length === 2);
    const shield = q('tower-shield-unique-unidentified.txt');
    assert.deepEqual([shield.type, shield.filters.misc_filters.filters.identified, shield.filters.type_filters.filters.rarity], ['Braced Tower Shield', { option: 'false' }, { option: 'unique' }]);
  });

  // Tests of 21/12/2026, real items from the debug log.
  const statOf = (n, re, range = BROAD) => plan('items/' + n, range).stats.find((s) => re.test(s.text));

  test('menor é melhor (EE2 better -1): tábua, arco e frasco buscam com máximo, no sentido certo', () => {
    const defer = statOf('ritual-tablet-reduced-tribute.txt', /^Deferring/);
    const reroll = statOf('ritual-tablet-reduced-tribute.txt', /^Rerolling/);
    assert.deepEqual([defer.tradeId, defer.min, defer.max, defer.enabled], ['explicit.stat_1345835998', null, -30, true]);
    assert.deepEqual([reroll.min, reroll.max], [null, -27]);
    const attr = statOf('warmonger-bow-reduced-attr.txt', /Attribute Requirements/);
    assert.deepEqual([attr.tradeId, attr.value, attr.min, attr.max], ['explicit.stat_3639275092', -35, null, -35]);
    assert.deepEqual([applyRange(plan('items/warmonger-bow-reduced-attr.txt'), EXACT).stats.find((s) => s === attr || s.key === attr.key).max], [-35]);
    const q = buildSearchQuery(plan('items/ritual-tablet-reduced-tribute.txt'), 'online').query;
    assert.deepEqual(q.stats[0].filters.find((f) => f.id === 'explicit.stat_1345835998').value, { max: -30 });
    // The site writes "#% reduced Flask Charges used": more is better there.
    const belt = (line) => buildPlan(parseItem(['Item Class: Belts', 'Rarity: Rare', 'Test Knot', 'Ornate Belt', '--------', 'Item Level: 80', '--------', '{ Suffix Modifier "Test" (Tier: 1) }', line].join('\n')), data, EXACT).stats[0];
    const charges = belt('17(16-18)% reduced Flask Charges used');
    assert.deepEqual([charges.tradeId, charges.value, charges.min, charges.max], ['explicit.stat_644456512', 17, 17, null]);
    assert.equal(lowerIsBetter('explicit.stat_1570770415'), false);
    // "+# to maximum Life" stays a minimum.
    assert.equal(statOf('behemoth-suit-rune-res.txt', /maximum Life/).lowerBetter, undefined);
  });

  test('único com "Adds 1 to 30(30-50)": mínimo pela média com a parte fixa (Wake of Destruction, Brain Rattler)', () => {
    const wake = statOf('wake-of-destruction-fixed-part.txt', /^Adds/);
    assert.deepEqual([wake.value, wake.lo, wake.hi, wake.ranged], [15.5, 15.5, 25.5, true]);
    assert.ok(wake.min <= wake.value, `Wake: min ${wake.min}`);
    const brain = statOf('brain-rattler-fixed-part.txt', /^Adds/);
    assert.deepEqual([brain.value, brain.lo, brain.hi], [56.5, 55.5, 58]);
    assert.ok(brain.min <= 56.5 && brain.min >= 55.5, `Brain Rattler: min ${brain.min}`);
  });

  test('rolagem antiga fora da faixa (Morior Invictus 265(300-400)): mínimo não passa do próprio item', () => {
    const armour = statOf('morior-invictus-legacy-roll.txt', /Armour, Evasion and Energy Shield/);
    assert.deepEqual([armour.lo, armour.hi], [265, 400]);
    assert.ok(armour.min <= 265, `min ${armour.min}`);
  });

  test('pseudo de resistência soma a runa (Behemoth Suit: 32 + 36 = 68, como o EE2)', () => {
    const res = plan('items/behemoth-suit-rune-res.txt', EXACT).stats.find((s) => s.tradeId === 'pseudo.pseudo_total_elemental_resistance');
    assert.equal(res.value, 68);
  });

  test('implícito de duas linhas da Ritual Dagger casa com implicit.stat_435806025 (EE2)', () => {
    const p = plan('items/ritual-dagger-corrupted-blood.txt');
    assert.deepEqual(p.unmatched, []);
    const s = p.stats.find((x) => x.tradeId === 'implicit.stat_435806025');
    assert.deepEqual([s?.value, s?.text.split('\n').length], [23, 2]);
  });

  test('mods não revelados (Heart of the Well): contagem de "Unrevealed" ligada e filtro "veiled" na busca, como o EE2', () => {
    const p = plan('items/heart-of-the-well-unrevealed.txt');
    assert.deepEqual(p.unmatched, []);
    const u = p.stats.find((s) => s.tradeId === 'pseudo.pseudo_number_of_unrevealed_mods');
    assert.deepEqual([u?.value, u?.min, u?.enabled], [4, 4, true]);
    const q = buildSearchQuery(p, 'online').query;
    assert.deepEqual(q.filters.misc_filters.filters.veiled, { option: 'true' });
    assert.deepEqual(q.stats[0].filters.find((f) => f.id === u.tradeId).value, { min: 4 });
    const off = { ...p, stats: p.stats.map((s) => ({ ...s, enabled: false })) };
    assert.equal(buildSearchQuery(off, 'online').query.filters.misc_filters?.filters?.veiled, undefined);
  });

  test('tábua mágica não identificada: os usos restantes entram na busca', () => {
    const text = ['Item Class: Tablet', 'Rarity: Magic', 'Delirium Tablet', '--------', 'Item Level: 82', '--------', '{ Implicit Modifier }', 'Adds a Mirror of Delirium to a Map', '10 uses remaining', '--------', 'Unidentified (Tier 2)'].join('\n');
    const uses = buildPlan(parseItem(text), data, BROAD).stats.filter((s) => s.tradeId === 'pseudo.pseudo_number_of_uses_remaining');
    assert.deepEqual(uses.map((s) => [s.value, s.min, s.enabled]), [[10, 10, true]]);
  });

  test('item que não muda mais (corrompido, espelhado, santificado) busca pelo dano que tem, sem simular qualidade', () => {
    const bow = ['Item Class: Bows', 'Rarity: Rare', 'Test Bow', 'Obliterator Bow', '--------', 'Physical Damage: 100-200 (augmented)', 'Attacks per Second: 1.20', '--------', 'Item Level: 80', '--------', '{ Prefix Modifier "Cruel" (Tier: 2) — Damage, Physical, Attack }', '154(135-154)% increased Physical Damage'].join('\n');
    const pdps = (text) => buildPlan(parseItem(text), data, BROAD).stats.find((s) => s.propKey === 'pdps').min;
    assert.equal(pdps(bow), 194);
    for (const state of ['Corrupted', 'Mirrored', 'Sanctified']) assert.equal(pdps(`${bow}\n--------\n${state}`), 162, state);
    assert.equal(pdps(bow.replace('Item Class: Bows', 'Item Class: Traps')), 194);
  });

  test('armadura com "Armour, Evasion and Energy Shield": a qualidade simulada multiplica o total, e o aumento dá a faixa do único', () => {
    const text = ['Item Class: Body Armours', 'Rarity: Rare', 'Test Coat', 'Grand Regalia', '--------', 'Armour: 300 (augmented)', '--------', 'Item Level: 80', '--------', '{ Prefix Modifier "Test" (Tier: 1) — Armour }', '100(90-100)% increased Armour, Evasion and Energy Shield'].join('\n');
    assert.equal(buildPlan(parseItem(text), data, EXACT).stats.find((s) => s.propKey === 'ar').value, 360);
    const unique = buildPlan(parseItem(text.replace('Rarity: Rare', 'Rarity: Unique')), data, EXACT).stats.find((s) => s.propKey === 'ar');
    assert.deepEqual([unique.value, Math.round(unique.lo), Math.round(unique.hi)], [360, 342, 360]);
  });

  test('corrupção que só existe no site como (Local): velocidade de ataque da arma e bloqueio do escudo', () => {
    const plan = (cls, base, line) => buildPlan(parseItem([`Item Class: ${cls}`, 'Rarity: Rare', 'Test Name', base, '--------', 'Item Level: 80', '--------', line + ' (enchant)', '--------', 'Corrupted'].join('\n')), data, EXACT);
    const mace = plan('Two Hand Maces', 'Ironwood Greathammer', '7% increased Attack Speed');
    assert.deepEqual([mace.stats.find((s) => s.tag === 'enchant')?.tradeId, mace.unmatched], ['enchant.stat_210067635', []]);
    const shield = plan('Shields', 'Splintered Tower Shield', '12% increased Block chance');
    assert.deepEqual([shield.stats.find((s) => s.tag === 'enchant')?.tradeId, shield.unmatched], ['enchant.stat_2481353198', []]);
  });

  test('joia mágica corrompida só compara com corrompidas; Waystone normal só com normais', () => {
    const jewel = ['Item Class: Jewels', 'Rarity: Magic', 'Sapphire of Test', '--------', 'Item Level: 80', '--------', 'Corrupted'].join('\n');
    assert.equal(buildPlan(parseItem(jewel), data, BROAD).filters.corrupted, 'yes');
    const way = buildPlan(parseItem(['Item Class: Waystones', 'Rarity: Normal', 'Waystone (Tier 15)', '--------', 'Item Level: 80'].join('\n')), data, BROAD);
    assert.deepEqual(way.filters.rarity, { enabled: true, value: 'normal' });
  });

  test('tábua única: os usos restantes entram ligados', () => {
    const p = plan('itens-pt-21-12#7');
    const uses = p.stats.find((s) => s.tradeId === 'pseudo.pseudo_number_of_uses_remaining');
    assert.deepEqual([uses?.enabled, uses?.min], [true, 5]);
  });

  test('joia histórica: procura pelo nome do verso, sem mínimo no número', () => {
    const text = ['Item Class: Jewels', 'Rarity: Unique', 'Undying Hate', 'Timeless Jewel', '--------', 'Item Level: 80', '--------', '{ Unique Modifier }', 'Glorifying the defilement of 23591(79-30977) souls in tribute to Ulaman', 'Passives in radius are Conquered by the Abyssals', 'Desecration makes this item unstable'].join('\n');
    for (const range of [EXACT, BROAD]) {
      const s = buildPlan(parseItem(text), data, range).stats.find((x) => x.tradeId === 'explicit.stat_3418580811|28');
      assert.deepEqual([s?.enabled, s?.min, s?.max], [true, null, null]);
    }
  });

  done();
}
