// Comparison card text, copied item reading and the build sheet, with the real item texts. Usage: node --no-warnings scripts/test-compare-text.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') || spec.startsWith('../')) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx),
});
const ct = await import('../renderer/src/web/compare/compare-text.ts');
const view = await import('../renderer/src/web/compare/compare-view.ts');
const model = await import('../renderer/src/web/compare/compare-model.ts');
const { readItemText, slotIcon } = await import('../renderer/src/web/compare/item-text.ts');
const sheet = await import('../renderer/src/web/upgrader/pob-sheet.ts');
const { EN } = await import('../renderer/src/web/i18n/en.ts');
const { PT_BR } = await import('../renderer/src/web/i18n/pt-BR.ts');

const require = createRequire(import.meta.url);
const { looksLikeItem, isPtItem, withoutWarning } = require('../main/src/app/item-text.cjs');
const { normalizeMetrics, evaluateItem } = require('../main/src/pob/pob-evaluator.cjs');

let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'scripts', 'fixtures');
const EN_ITEMS = Object.fromEntries(fs.readdirSync(path.join(fixtures, 'items')).map((f) => [f.replace('.txt', ''), fs.readFileSync(path.join(fixtures, 'items', f), 'utf8')]));
const PT_ITEMS = fs.readFileSync(path.join(fixtures, 'itens-pt.txt'), 'utf8').split(/^=====\r?$/m).map((s) => s.trim()).filter(Boolean);
const ptItem = (name) => {
  const found = PT_ITEMS.find((t) => t.split('\n').slice(2, 4).some((l) => l.trim() === name));
  assert.ok(found, `PT fixture not found: ${name}`);
  return found;
};

// Same lookup and parameter filling as I18n.t; game markers ({g:...}) are left as they are.
const makeI18n = (dict, locale) => ({
  locale: () => locale,
  t(key, params) {
    let s = dict[key] ?? key;
    if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  },
});
const I18N = [makeI18n(EN, 'en-US'), makeI18n(PT_BR, 'pt-BR')];
const [en, pt] = I18N;
const UNFILLED = /\{(?!g:|n:)[a-z]+\}/i;

// --- item-text.cjs: is the clipboard an item? ---

test('every real item text is seen as an item, Portuguese ones as Portuguese', () => {
  for (const [name, t] of Object.entries(EN_ITEMS)) {
    assert.ok(looksLikeItem(t), name);
    assert.equal(isPtItem(t), false, name);
    assert.ok(looksLikeItem(t.replace(/\n/g, '\r\n')), name + ' (CRLF)');
  }
  for (const t of PT_ITEMS) {
    assert.ok(looksLikeItem(t), t.split('\n')[2]);
    assert.ok(isPtItem(t), t.split('\n')[2]);
  }
});

test('broken copies are not items: missing a header line, mixed languages, plain text', () => {
  const ring = EN_ITEMS['breach-ring'];
  assert.equal(looksLikeItem(ring.replace(/^Rarity: .*$/m, '')), false);
  assert.equal(looksLikeItem(ring.replace(/^Item Class: .*$/m, '')), false);
  assert.equal(looksLikeItem(ring.replace('Rarity: Rare', 'Raridade: Raro')), false);
  assert.equal(looksLikeItem(ring.replace(/^Item Class:/m, '  Item Class:')), false);
  assert.equal(looksLikeItem(''), false);
  assert.equal(looksLikeItem('Rarity: Rare'), false);
  assert.equal(looksLikeItem('https://pobb.in/abc'), false);
  assert.equal(isPtItem(ring), false);
});

// --- item-text.ts: reading a copied item for the card ---

test('English rare ring: name, base, rarity, implicit and explicit mods without roll ranges', () => {
  const it = readItemText(EN_ITEMS['breach-ring']);
  assert.deepEqual([it.name, it.base, it.rarity], ['Golem Finger', 'Breach Ring', 'rare']);
  assert.deepEqual(it.mods[0], { text: 'Maximum Quality is 50%', kind: 'implicit' });
  assert.deepEqual(
    it.mods.slice(1).map((m) => [m.text, m.kind]),
    [
      ['Adds 1 to 5 Lightning damage to Attacks', 'explicit'],
      ['+92 to maximum Mana', 'explicit'],
      ['+31 to Strength', 'explicit'],
      ['+24 to Intelligence', 'explicit'],
      ['59% increased Mana Regeneration Rate', 'explicit'],
    ],
  );
  assert.deepEqual(it.flags, []);
});

test('English fractured bow: properties capped at four, rune, fractured, desecrated and crafted mods, flag', () => {
  const it = readItemText(EN_ITEMS['obliterator-bow']);
  assert.deepEqual(it.props, [
    { label: 'Quality', value: '+20%' },
    { label: 'Physical Damage', value: '208-385' },
    { label: 'Elemental Damage', value: '96-151 (fire), 10-228 (lightning)' },
    { label: 'Critical Hit Chance', value: '9.88%' },
  ]);
  const kinds = Object.fromEntries(it.mods.map((m) => [m.text, m.kind]));
  assert.equal(kinds['Bow Attacks fire an additional Arrow'], 'rune');
  assert.equal(kinds['50% reduced Projectile Range'], 'implicit');
  assert.equal(kinds['179% increased Physical Damage'], 'fractured');
  assert.equal(kinds['Adds 96 to 151 Fire Damage'], 'explicit');
  assert.equal(kinds['+4.88% to Critical Hit Chance'], 'explicit');
  assert.equal(kinds['+24% to Critical Damage Bonus'], 'desecrated');
  assert.equal(kinds['+2 to Level of all Attack Skills'], 'crafted');
  assert.deepEqual(it.flags, ['Fractured Item']);
});

test('the same bow copied in Portuguese gives the same card values', () => {
  const a = readItemText(EN_ITEMS['obliterator-bow']);
  const b = readItemText(ptItem('PreparaçãoPavor'));
  assert.deepEqual([b.name, b.base, b.rarity], ['PreparaçãoPavor', 'Arco Obliterador', 'rare']);
  assert.deepEqual(b.props.map((p) => p.value), a.props.map((p) => p.value));
  assert.deepEqual(b.mods.map((m) => m.kind), a.mods.map((m) => m.kind));
  assert.deepEqual(b.flags, ['Item Rompido']);
});

test('unique belt: implicits and unique mods, no note or requirement lines', () => {
  const it = readItemText(EN_ITEMS['headhunter']);
  assert.deepEqual([it.name, it.base, it.rarity], ['Headhunter', 'Heavy Belt', 'unique']);
  assert.deepEqual(it.mods.slice(0, 2), [
    { text: '21% increased Stun Threshold', kind: 'implicit' },
    { text: 'Has 2 Charm Slots', kind: 'implicit' },
  ]);
  assert.ok(it.mods.some((m) => m.text === 'When you kill a Rare monster, you gain its Modifiers for 60 seconds'));
});

test('the lore text of a unique is not shown as mods', () => {
  for (const [label, raw, lore] of [
    ['Headhunter', EN_ITEMS['headhunter'], '- Lavianga, Advisor to Kaom'],
    ['Pillar of the Caged God', EN_ITEMS['pillar-of-the-caged-god'], 'Forged to rule the waves and tide'],
    ['Caça-cabeças', ptItem('Caça-cabeças'), '- Lavianga, Conselheiro de Kaom'],
    ['Chama Sagrada', ptItem('Chama Sagrada'), 'A vida sempre se renova.'],
  ]) {
    const it = readItemText(raw);
    assert.ok(!it.mods.some((m) => m.text === lore), `${label}: "${lore}" listed as a mod`);
  }
});

test('corrupted unique quarterstaff: price note skipped, corrupted flag kept', () => {
  const it = readItemText(EN_ITEMS['pillar-of-the-caged-god']);
  assert.deepEqual([it.name, it.base, it.rarity], ['Pillar of the Caged God', 'Long Quarterstaff', 'unique']);
  assert.ok(!it.props.some((p) => p.label === 'Note'));
  assert.ok(it.flags.includes('Corrupted'));
  assert.ok(it.mods.some((m) => m.text === '16% increased Melee Strike Range with this weapon' && m.kind === 'implicit'));
});

test('the same item shows the same properties in English and Portuguese', () => {
  const a = readItemText(EN_ITEMS['headhunter']);
  const b = readItemText(ptItem('Caça-cabeças'));
  assert.deepEqual(b.props.map((p) => p.value), a.props.map((p) => p.value));
});

test('the sockets line is never a property, in either language', () => {
  for (const t of Object.values(EN_ITEMS)) assert.ok(!readItemText(t).props.some((p) => p.label === 'Sockets'));
  for (const t of PT_ITEMS) {
    const it = readItemText(t);
    assert.ok(!it.props.some((p) => p.label === 'Encaixes'), `${it.name}: ${JSON.stringify(it.props)}`);
  }
});

test('Portuguese headers: broken (Rompido), desecrated (Profanado) and crafted (Criou) mods', () => {
  const it = readItemText(ptItem('TrilhaPerdição'));
  const kinds = Object.fromEntries(it.mods.map((m) => [m.text, m.kind]));
  assert.equal(kinds['Velocidade de movimento aumentada em 35%'], 'fractured');
  assert.equal(kinds['Velocidade de recarga aumentada em 29%'], 'desecrated');
  assert.equal(kinds['+15 de espírito'], 'crafted');
  assert.equal(kinds['+38% à resistência a dano de fogo'], 'explicit');
  assert.equal(kinds['+1 modificador de sufixo permitido'], 'rune');
  assert.deepEqual(it.props[0], { label: 'Qualidade', value: '+20%' });
});

test('Portuguese rarities become the English words the card uses', () => {
  assert.equal(readItemText(ptItem('TrilhaPerdição')).rarity, 'rare');
  assert.equal(readItemText(ptItem('Caça-cabeças')).rarity, 'unique');
});

test('an item with the "cannot use" warning shows its own name and base, in both languages', () => {
  const trap = readItemText(EN_ITEMS['snare-trap-cannot-use']);
  assert.deepEqual([trap.name, trap.base, trap.rarity], ['Dread Tool', 'Snare Trap', 'rare']);
  const helm = ptItem('Chama Sagrada').replace(/^(Raridade: .*)$/m, '$1\nVocê não pode usar este item. Os efeitos serão ignorados\n--------');
  assert.deepEqual(readItemText(helm), readItemText(ptItem('Chama Sagrada')));
});

test('PoB2 gets the item without the "cannot use" warning, which it takes for the name', () => {
  const trap = EN_ITEMS['snare-trap-cannot-use'];
  assert.match(withoutWarning(trap), /^Item Class: Traps\r?\nRarity: Rare\r?\nDread Tool\r?\nSnare Trap\r?\n-{8}/);
  assert.match(withoutWarning('Rarity: Rare\nVocê não pode usar este item. Os efeitos serão ignorados\n--------\nDread Tool\nSapphire Ring'), /^Rarity: Rare\nDread Tool\nSapphire Ring$/);
  assert.equal(withoutWarning(EN_ITEMS['breach-ring']), EN_ITEMS['breach-ring']);
});

test('PoB2 text (an item for sale) shows its mods, properties and flags', () => {
  const sold = readItemText(`Rarity: RARE
Test Thing
Grand Regalia
Armour: 218
Energy Shield: 90
Item Level: 82
Quality: 20
Sockets: S S
Rune: None
LevelReq: 65
Implicits: 2
{enchant}{rune}+12% to Cold Resistance
+10% to all Elemental Resistances
{fractured}+100 to maximum Life
{desecrated}+30% to Fire Resistance
{crafted}Has 1 Charm Slot
50% increased Energy Shield
Corrupted`);
  assert.deepEqual([sold.name, sold.base, sold.rarity, sold.flags], ['Test Thing', 'Grand Regalia', 'rare', ['Corrupted']]);
  assert.deepEqual(sold.props.map((p) => `${p.label} ${p.value}`), ['Armour 218', 'Energy Shield 90', 'Item Level 82', 'Quality +20%']);
  assert.deepEqual(sold.mods, [
    { text: '+12% to Cold Resistance', kind: 'rune' },
    { text: '+10% to all Elemental Resistances', kind: 'implicit' },
    { text: '+100 to maximum Life', kind: 'fractured' },
    { text: '+30% to Fire Resistance', kind: 'desecrated' },
    { text: 'Has 1 Charm Slot', kind: 'crafted' },
    { text: '50% increased Energy Shield', kind: 'explicit' },
  ]);
  const magic = readItemText('Rarity: MAGIC\nHealthy Rawhide Belt\nItem Level: 40\nImplicits: 0\n+20 to maximum Life');
  assert.deepEqual([magic.name, magic.base, magic.mods.length], ['Healthy Rawhide Belt', '', 1]);
});

test('Windows line endings and extra blank lines read the same', () => {
  for (const t of [...Object.values(EN_ITEMS), ...PT_ITEMS]) {
    const a = readItemText(t);
    assert.deepEqual(readItemText(t.replace(/\n/g, '\r\n')), a);
    assert.deepEqual(readItemText('\n\n' + t.replace(/--------/g, '\n--------\n') + '\n\n'), a);
  }
});

test('broken copies: no rarity line gives nothing; only the header still gives a name', () => {
  const ring = EN_ITEMS['breach-ring'];
  assert.equal(readItemText(ring.replace(/^Rarity: .*$/m, '')), null);
  assert.equal(readItemText(''), null);
  assert.equal(readItemText('--------\n--------'), null);
  assert.equal(readItemText('random clipboard text'), null);
  const head = readItemText(ring.split('--------')[0]);
  assert.deepEqual([head.name, head.base, head.props, head.mods], ['Golem Finger', 'Breach Ring', [], []]);
  // Rarity moved below the first separator: the card cannot read it.
  assert.equal(readItemText(ring.replace('Rarity: Rare\n', '').replace('--------', 'Rarity: Rare\n--------').replace(/^Rarity: Rare\n/m, '--------\nRarity: Rare\n')), null);
  const cut = readItemText(ring.slice(0, ring.indexOf('{ Prefix')));
  assert.deepEqual(cut.mods, [{ text: 'Maximum Quality is 50%', kind: 'implicit' }]);
});

test('a mod header cut from its lines adds nothing; a line tag sets the kind', () => {
  const ring = EN_ITEMS['breach-ring'];
  const cut = ring.slice(0, ring.indexOf('Adds 1 to 5'));
  assert.deepEqual(readItemText(cut).mods, [{ text: 'Maximum Quality is 50%', kind: 'implicit' }]);
  const tagged = readItemText(ring.replace('+92(90-104) to maximum Mana', '+92(90-104) to maximum Mana (crafted)'));
  assert.deepEqual(tagged.mods.find((m) => m.text === '+92 to maximum Mana'), { text: '+92 to maximum Mana', kind: 'crafted' });
});

test('weapon icons follow the base name; other slots have their own icon', () => {
  assert.equal(slotIcon('Weapon 1', 'Obliterator Bow'), 'bow');
  assert.equal(slotIcon('Weapon 1', 'Long Quarterstaff'), 'qstaff');
  assert.equal(slotIcon('Weapon 2', 'Expert Crossbow'), 'crossbow');
  assert.equal(slotIcon('Weapon 1 Swap', 'Heavy Belt'), 'sword');
  assert.equal(slotIcon('Weapon 1', ''), 'sword');
  assert.equal(slotIcon('Weapon 2', 'Tower Shield'), 'buckler');
  assert.equal(slotIcon('Belt', 'Heavy Belt'), 'belt');
  assert.equal(slotIcon('Ring 2', 'Breach Ring'), 'ringIc');
  assert.equal(slotIcon('Helmet', ''), 'helmet');
  assert.equal(slotIcon('Body Armour', ''), 'armour');
  assert.equal(slotIcon('Jewel 26725', ''), 'gem');
  assert.equal(slotIcon('', ''), 'gem');
});

// --- compare-text.ts ---

const ROW = (key, over = {}) => ({ key, label: 'Fallback ' + key, absolute_delta: 0, percent_delta: 0, cur: 0, cand: 0, ...over });

test('row and slot labels come from the dictionary, unknown ones keep their own text', () => {
  assert.equal(ct.rowLabel(en, ROW('life')), 'Life');
  assert.equal(ct.rowLabel(pt, ROW('life')), PT_BR['compare.row.life']);
  assert.equal(ct.rowLabel(en, ROW('mystery')), 'Fallback mystery');
  assert.equal(ct.slotLabel(en, 'Weapon 1 Swap'), 'Weapon 1 (swap)');
  assert.equal(ct.slotLabel(en, 'Socket 3'), '{g:socket} 3');
  assert.equal(ct.slotLabel(en, 'Jewel 26725'), 'Jewel 26725');
  assert.equal(ct.slotLabel(en, 'Socket x'), 'Socket x');
});

test('every row and slot the evaluator can send has a label in both languages', () => {
  const keys = ['primary_offense', 'ehp', 'worst_max_hit', 'life', 'energy_shield', 'spirit', 'mana', 'armour', 'evasion', 'movement_speed', 'speed', 'crit_chance', 'crit_multi', 'block', 'mana_cost', 'fire_res', 'cold_res', 'lightning_res', 'chaos_res'];
  for (const i18n of I18N) {
    for (const k of keys) assert.ok(!ct.rowLabel(i18n, ROW(k)).startsWith('compare.'), `${i18n.locale()} ${k}`);
    for (const s of ['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt', 'Socket 1'])
      assert.ok(!ct.slotLabel(i18n, s).startsWith('compare.'), `${i18n.locale()} ${s}`);
  }
});

test('deltas: percent with one decimal, true minus sign, locale decimal mark', () => {
  assert.equal(ct.rowDelta(ROW('primary_offense', { absolute_delta: 100, percent_delta: 10 }), 'en-US'), '+10.0%');
  assert.equal(ct.rowDelta(ROW('primary_offense', { absolute_delta: -65, percent_delta: -6.5 }), 'pt-BR'), '−6,5%');
  assert.equal(ct.rowDelta(ROW('ehp', { absolute_delta: 0, percent_delta: 0 }), 'en-US'), '0.0%');
});

test('deltas without a percent use the absolute value, compact when large', () => {
  assert.equal(ct.rowDelta(ROW('primary_offense', { absolute_delta: 50, percent_delta: null }), 'en-US'), '+50');
  assert.equal(ct.rowDelta(ROW('ehp', { absolute_delta: -12345, percent_delta: null }), 'en-US'), '−12.3K');
  assert.equal(ct.rowDelta(ROW('ehp', { absolute_delta: 3.25, percent_delta: NaN }), 'en-US'), '+3.25');
  assert.equal(ct.rowDelta(ROW('ehp', { absolute_delta: 7, percent_delta: Infinity }), 'en-US'), '+7');
  assert.equal(ct.rowDelta(ROW('ehp', { absolute_delta: undefined, percent_delta: undefined }), 'en-US'), '0');
});

test('resistances and other point rows show points, with a custom unit when given', () => {
  assert.equal(ct.rowDelta(ROW('fire_res', { absolute_delta: -5, percent_delta: null }), 'en-US'), '−5%');
  assert.equal(ct.rowDelta(ROW('chaos_res', { absolute_delta: 12, percent_delta: 99 }), 'en-US', ' pts'), '+12 pts');
  // PoB's 1.2 - 1.1 multiplier, scaled by 100, is not exactly 10.
  assert.equal(ct.rowDelta(ROW('movement_speed', { absolute_delta: (1.2 - 1.1) * 100, percent_delta: null }), 'en-US'), '+10%');
  assert.equal(ct.rowDelta(ROW('crit_chance', { absolute_delta: 0.25, percent_delta: null }), 'pt-BR'), '+0,25%');
});

test('values before and after: compact numbers, % on point rows, empty when unknown', () => {
  assert.deepEqual(ct.rowValues(ROW('life', { cur: 2000, cand: 2100 }), 'en-US'), { cur: '2,000', cand: '2,100' });
  assert.deepEqual(ct.rowValues(ROW('life', { cur: 2000, cand: 2100 }), 'pt-BR'), { cur: '2.000', cand: '2.100' });
  assert.deepEqual(ct.rowValues(ROW('fire_res', { cur: 75, cand: 74 }), 'en-US'), { cur: '75%', cand: '74%' });
  assert.deepEqual(ct.rowValues(ROW('ehp', { cur: 123456, cand: 9999.6 }), 'en-US'), { cur: '123K', cand: '10,000' });
  assert.deepEqual(ct.rowValues(ROW('ehp', { cur: undefined }), 'en-US'), { cur: '', cand: '' });
});

test('warnings: every code is a full sentence in both languages', () => {
  const warnings = [
    { code: 'RES_CAP_LOST', metric: 'fire_res', values: { cur: 75, cand: 70, cap: 75 } },
    { code: 'RES_DEFICIT_WORSENED', metric: 'chaos_res', values: { cur: -10, cand: -30, cap: 75 } },
    { code: 'RESOURCE_FAILURE', metric: 'mana', values: { cand: 30.4, cap: 20.6 } },
    { code: 'RESOURCE_SHORT', metric: 'mana', values: { cand: 60.14, cap: 60 } },
    { code: 'MAIN_SKILL_INVALID', metric: 'primary_offense' },
    { code: 'ATTRIBUTE_REQUIREMENT_LOST', metric: 'strength', values: { cand: 60, cap: 90 } },
    { code: 'EQUIP_REQUIREMENT_NOT_MET', metric: 'intelligence', values: { cand: 10, cap: 114 } },
    { code: 'EQUIP_REQUIREMENT_NOT_MET', metric: 'level', values: { cand: 40, cap: 65 } },
    { code: 'SPIRIT_SHORTAGE', metric: 'spirit', values: { cand: 15 } },
    { code: 'SPIRIT_SHORTAGE_UNVERIFIED', metric: 'spirit', values: { cand: 23 } },
  ];
  for (const i18n of I18N) {
    for (const w of warnings) {
      const s = ct.warningText(i18n, w);
      assert.ok(s && !s.includes('compare.'), `${i18n.locale()} ${w.code}: ${s}`);
      assert.doesNotMatch(s, UNFILLED, `${i18n.locale()} ${w.code}: ${s}`);
    }
  }
  assert.equal(ct.warningText(en, warnings[0]), '{g:res.fire} drops below the cap: 75% → 70% (cap 75%)');
  assert.equal(ct.warningText(en, warnings[2]), 'Mana spent goes over regeneration: 30/s vs 21/s');
  assert.equal(ct.warningText(en, warnings[3]), 'Mana spent goes a little over regeneration: 60.1/s vs 60.0/s');
  assert.match(ct.warningText(I18N.find((i) => i.locale() === 'pt-BR'), warnings[3]), /60,1\/s .*60,0\/s/);
  assert.equal(ct.warningText(en, warnings[7]), "You can't use this item: it needs level 65 and you are 40");
});

test('warnings: unknown codes fall back to their text, then detail, then nothing', () => {
  assert.equal(ct.warningText(en, { code: 'NEW_CODE', text: 'Some text' }), 'Some text');
  assert.equal(ct.warningText(en, { code: 'NEW_CODE', detail: 'Detail' }), 'Detail');
  assert.equal(ct.warningText(en, { code: 'NEW_CODE' }), '');
  assert.equal(ct.warningText(en, { code: 'RES_CAP_LOST', text: 'no metric' }), 'no metric');
  assert.equal(ct.warningText(en, { code: 'RESOURCE_FAILURE' }), 'Mana spent goes over regeneration: 0/s vs 0/s');
});

test('item title: the base is split from "name, base", not repeated when they are the same', () => {
  const p = (item_name, base_type) => ({ item_name, base_type, rarity: 'RARE', baseline_line: '', rows: [], verdict: '', verdict_label: '' });
  assert.deepEqual(ct.itemTitle(p('Golem Finger, Breach Ring', 'Breach Ring')), { name: 'Golem Finger', base: 'Breach Ring' });
  assert.deepEqual(ct.itemTitle(p('Breach Ring', 'Breach Ring')), { name: 'Breach Ring', base: '' });
  assert.deepEqual(ct.itemTitle(p('Golem Finger', 'Breach Ring')), { name: 'Golem Finger', base: 'Breach Ring' });
  assert.deepEqual(ct.itemTitle(p('', '')), { name: '', base: '' });
  assert.deepEqual(ct.itemTitle({ item_name: undefined, base_type: undefined }), { name: '', base: '' });
  assert.equal(ct.stripBase('Caça-cabeças, Cinto Pesado', 'Cinto Pesado'), 'Caça-cabeças');
  assert.equal(ct.stripBase('X, Ring', ''), 'X, Ring');
});

// --- evaluator output through the card text (main and renderer together) ---

const base = (over = {}) => ({
  CombinedDPS: 1000, TotalDPS: 1000, TotalEHP: 10000, PhysicalMaximumHitTaken: 5000, FireMaximumHitTaken: 8000, ColdMaximumHitTaken: 8000,
  LightningMaximumHitTaken: 8000, ChaosMaximumHitTaken: 6000, Life: 2000, EnergyShield: 0, Mana: 400, MovementSpeedMod: 1.1, FireResist: 75,
  ColdResist: 75, LightningResist: 75, ChaosResist: 0, FireResistMax: 75, ColdResistMax: 75, LightningResistMax: 75, ChaosResistMax: 75,
  ManaPerSecondCost: 10, ManaRegenRecovery: 20, Str: 100, StrReq: 90, CharacterLevel: 60, ...over,
});

test('an evaluated item gives only known rows and complete warnings in both languages', () => {
  const host = {
    dispatchBridge(cmd) {
      if (cmd === 'parse_item') return { item: { name: 'Golem Finger', base_name: 'Breach Ring', type: 'Ring', level_req: 59, req_str: 0 }, compatible_slots: ['Ring 1'] };
      return {
        baseline: { metrics: base() },
        slots: [{ slot: 'Ring 1', candidate: { metrics: base({ Life: 2300, FireResist: 60, ColdResist: 70, ChaosResist: -20, ManaPerSecondCost: 30, Str: 50, MovementSpeedMod: 1.2, CritChance: 5 }) } }],
      };
    },
  };
  const out = evaluateItem(host, { buildInfo: { main_skill_identity: { skill_id: 'x', damage_owner: 'PLAYER' } } }, { item_raw: EN_ITEMS['breach-ring'] });
  const p = out.presentation;
  assert.ok(p.warnings.length >= 3, JSON.stringify(p.warnings));
  for (const i18n of I18N) {
    for (const row of p.rows) assert.ok(!ct.rowLabel(i18n, row).startsWith('compare.'), row.key);
    for (const row of p.rows) assert.match(ct.rowDelta(row, i18n.locale()), /^[+−]?[\d.,]+[KM]?(%| mil)?$/u, `${row.key}: ${ct.rowDelta(row, i18n.locale())}`);
    for (const w of p.warnings) {
      const s = ct.warningText(i18n, w);
      assert.ok(s && !s.includes('compare.'), `${w.code}: ${s}`);
      assert.doesNotMatch(s, UNFILLED);
    }
  }
  assert.deepEqual(ct.itemTitle(p), { name: 'Golem Finger', base: 'Breach Ring' });
  assert.equal(ct.slotLabel(en, out.slots[0].label), 'Ring 1');
});

// --- pob-sheet.ts: the loaded build's stats ---

const loaded = (raw) => ({ build: { normalized: normalizeMetrics(raw) } });

test('no build: every stat is a dash, nothing is listed on the sheet', () => {
  for (const b of [null, {}, { build: {} }, { build: { normalized: null } }, { build: { normalized: 5 } }, { build: { normalized: { offense: null, defense: 'x' } } }]) {
    assert.deepEqual(sheet.barStats(b, en).map((s) => s.value), ['—', '—', '—', '—']);
    assert.deepEqual(sheet.sheetStats(b, en), { off: [], def: [] });
    assert.deepEqual(sheet.sheetResists(b, en).map((r) => [r.value, r.low]), [['—', false], ['—', false], ['—', false], ['—', false]]);
  }
});

test('top bar: DPS, EHP, life and ES, compact from 10 thousand, in the UI locale', () => {
  const b = loaded(base({ CombinedDPS: 123456, TotalEHP: 9999 }));
  assert.deepEqual(sheet.barStats(b, en).map((s) => [s.key, s.value]), [['dps', '123K'], ['ehp', '9,999'], ['life', '2,000'], ['es', '0']]);
  assert.deepEqual(sheet.barStats(b, pt).map((s) => s.value).slice(1, 3), ['9.999', '2.000']);
  assert.equal(sheet.barStats(b, pt)[2].label, PT_BR['compare.row.life']);
});

test('main damage: CombinedDPS, then TotalDPS, then FullDPS', () => {
  assert.equal(sheet.barStats(loaded({ TotalDPS: 500, FullDPS: 900 }), en)[0].value, '500');
  assert.equal(sheet.barStats(loaded({ FullDPS: 900 }), en)[0].value, '900');
});

test('no damage: only a loaded build whose damage and Full DPS both show as 0', () => {
  for (const b of [null, {}, { build: {} }, loaded({ CombinedDPS: 1 }), loaded({ CombinedDPS: 0, FullDPS: 900 })]) assert.equal(sheet.dealsNoDamage(b), false);
  for (const b of [loaded({ CombinedDPS: 0 }), loaded({ CombinedDPS: 0.3, FullDPS: 0 }), loaded({ Life: 1000 })]) assert.equal(sheet.dealsNoDamage(b), true);
});

test('sheet: zero and unknown stats are left out; the largest hit is the worst of the five', () => {
  const s = sheet.sheetStats(loaded(base({ CritChance: 12.345, Speed: 1.456, Armour: 0, Evasion: 3273 })), en);
  assert.deepEqual(s.off.map((x) => [x.key, x.value]), [['dps', '1,000'], ['crit', '12.3%'], ['speed', '1.46'], ['mana', '400']]);
  assert.deepEqual(s.def.map((x) => [x.key, x.value]), [['ehp', '10K'], ['life', '2,000'], ['evasion', '3,273'], ['maxhit', '5,000']]);
  const noHit = sheet.sheetStats(loaded({ PhysicalMaximumHitTaken: 0, FireMaximumHitTaken: -5 }), en);
  assert.ok(!noHit.def.some((x) => x.key === 'maxhit'));
});

test('resistances: rounded, low below the cap, chaos only when negative', () => {
  const r = sheet.sheetResists(loaded({ FireResist: 75, ColdResist: 74.4, LightningResist: 90, ChaosResist: -60 }), en);
  assert.deepEqual(r.map((x) => [x.key, x.value, x.low]), [['fire', '75%', false], ['cold', '74%', true], ['lightning', '90%', false], ['chaos', '-60%', true]]);
  const chaosZero = sheet.sheetResists(loaded({ ChaosResist: 0 }), en);
  assert.deepEqual([chaosZero[3].value, chaosZero[3].low], ['0%', false]);
  for (const i18n of I18N) for (const x of sheet.sheetResists(null, i18n)) assert.ok(!x.label.startsWith('compare.'));
});

// --- compare-view.ts / compare-model.ts: the overlay card ---

const row = (key, cur, cand, extra = {}) => ({ key, label: key, cur, cand, absolute_delta: cand - cur, percent_delta: cur ? ((cand - cur) / cur) * 100 : null, direction: cand >= cur ? 'positive' : 'negative', ...extra });

test('short rows: damage and effective life always, then what changed, never the resistances', () => {
  const rows = [row('primary_offense', 100, 100), row('ehp', 50, 60), row('worst_max_hit', 9, 8), row('life', 10, 12), row('mana', 5, 5), row('fire_res', 7, 52), row('movement_speed', 10, 30)];
  assert.deepEqual(view.compactRows(rows, 'Helmet').map((r) => r.key), ['primary_offense', 'ehp', 'life']);
  assert.deepEqual(view.compactRows(rows, 'Boots').map((r) => r.key), ['primary_offense', 'ehp', 'movement_speed', 'life']);
});

test('short rows stop at five', () => {
  const rows = ['primary_offense', 'ehp', 'speed', 'crit_chance', 'life', 'spirit', 'mana'].map((k) => row(k, 10, 20));
  assert.equal(view.compactRows(rows, 'Weapon 1').length, 5);
});

test('damage in full on the card, short in the Upgrader panel', () => {
  const dps = row('primary_offense', 112358.6, 92838);
  assert.equal(model.rowView(pt, dps, 10_000_000).cur, '112.359');
  assert.notEqual(model.rowView(pt, dps).cur, '112.359');
});

test('a percentage that says nothing becomes the plain difference', () => {
  assert.equal(ct.rowDelta(row('spirit', -59, -233), 'pt-BR'), '−174');
  assert.equal(ct.rowDelta(row('life', 5000, 5001), 'pt-BR'), '+1');
  assert.equal(ct.rowDelta(row('life', 100, 110), 'pt-BR'), '+10,0%');
});

test('slot, score and resistances of an answer', () => {
  const pres = { verdict: 'MINOR_UPGRADE', score: 58.6, rows: [], resists: [{ key: 'fire', cur: 7, cand: 52, cap: 75 }, { key: 'cold', cur: 14.2, cand: 14, cap: 75 }] };
  const data = { slots: [{ pob_slot: 'Ring 1', is_recommended: false }, { pob_slot: 'Ring 2', is_recommended: true }] };
  assert.equal(model.pickSlot(data, '').pob_slot, 'Ring 2');
  assert.equal(model.pickSlot(data, 'Ring 1').pob_slot, 'Ring 1');
  assert.equal(model.pickSlot({}, ''), null);
  assert.equal(model.verdictTone(pres), 'good');
  assert.equal(model.scoreOf(pres), 59);
  assert.equal(model.scoreOf({}), null);
  assert.deepEqual(model.resistViews(pt, pres).map((r) => [r.cur, r.value, r.delta, r.tone]), [['7', '52%', '+45', 'pos'], ['14', '14%', '', 'neu']]);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Comparação (textos, item copiado e ficha): ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
