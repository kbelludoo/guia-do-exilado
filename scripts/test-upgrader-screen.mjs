// Usage: npm run test:upgrader-screen
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const web = '../renderer/src/web/upgrader/';
const { pobInstallState } = await import('../renderer/src/web/background/pob-install.ts');
const { classArt } = await import(web + '../ui/class-art.ts');
const { gearSlots, keepsPickedSlot, pobSlotName, screenSlot, slotKey } = await import(web + 'gear-slots.ts');
const { cardOfEquipped, cardOfListing } = await import(web + 'item-card.ts');
const { SORT_MODES, sortListings } = await import(web + 'listings.ts');
const { PT_BR } = await import('../renderer/src/web/i18n/pt-BR.ts');
const { EN } = await import('../renderer/src/web/i18n/en.ts');
const { activeStageFromPobXml } = createRequire(import.meta.url)('../main/src/follow/pob-follow.cjs');

const root = path.join(import.meta.dirname, '..');
const xml = fs.readFileSync(path.join(root, 'scripts/fixtures/follow/pob-zahduk.xml'), 'utf8');
let checked = 0;
let errors = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${err.message}`);
  }
};

test('every art in the table has its file', () => {
  const src = fs.readFileSync(path.join(root, 'renderer/src/web/ui/class-art.ts'), 'utf8');
  const names = [...src.matchAll(/^ {2}'?([a-z-]+)'?: \d+,/gm)].map((m) => m[1]);
  assert.equal(names.length, 37);
  for (const n of names) assert.ok(fs.existsSync(path.join(root, 'renderer/public/builds', `${n}.webp`)), n);
});

test('the ascendancy wins, the class stands in, an unknown name has no art', () => {
  assert.equal(classArt('Sorceress', 'Stormweaver').src, 'builds/stormweaver.webp');
  assert.equal(classArt('Sorceress', 'None').src, 'builds/sorceress.webp');
  assert.equal(classArt('Warrior', 'Smith of Kitava').src, 'builds/smith-of-kitava.webp');
  assert.equal(classArt('toString', 'constructor'), null);
  assert.equal(classArt('', ''), null);
});

test('while PoB2 is still being looked for, the page does not say it is missing', () => {
  const pob = (pobPath, busy, valid) => ({ pobConfig: () => ({ pobPath }), busy: () => busy, validation: () => (valid === undefined ? null : { valid }) });
  assert.equal(pobInstallState(pob('', true)), 'searching');
  assert.equal(pobInstallState(pob('', false)), 'missing');
  assert.equal(pobInstallState(pob('C:/PoB2', true)), 'ok');
  assert.equal(pobInstallState(pob('C:/PoB2', false, false)), 'bad');
});

test('PoB2 slot names', () => {
  assert.equal(pobSlotName('weapon'), 'Weapon 1');
  assert.equal(pobSlotName('flask2'), 'Flask 2');
  assert.equal(pobSlotName('charm3'), 'Charm 3');
  assert.equal(pobSlotName('nothing'), '');
});

const stage = activeStageFromPobXml(xml);
test('a build that uses another weapon set shows and searches that set', () => {
  const item = (name) => ({ name, base: name, rarity: 'RARE' });
  const st = { ...stage, items: [{ slot: 'weapon', ...item('A') }, { slot: 'offhand', ...item('B') }], otherWeapons: [{ slotName: 'Weapon 1 Swap', item: item('C') }] };
  const names = (...slots) => gearSlots(st, slots.map((slot_name) => ({ slot_name, is_jewel: false }))).filter((s) => /^Weapon/.test(s.slotName)).map((s) => [s.slotName, s.item?.name]);
  assert.deepEqual(names('Weapon 1', 'Weapon 2'), [['Weapon 1', 'A'], ['Weapon 2', 'B']]);
  assert.deepEqual(names('Weapon 1 Swap', 'Weapon 2 Swap'), [['Weapon 1', 'C'], ['Weapon 2', undefined]]);
  assert.equal(screenSlot('Weapon 2 Set 3'), 'Weapon 2');
  assert.equal(screenSlot('Helmet'), 'Helmet');
});

test('the character file brings the weapons of the other sets', () => {
  const swapped = activeStageFromPobXml(xml.replaceAll('name="Weapon 1 Swap"', 'name="-"').replaceAll('name="Weapon 1"', 'name="Weapon 1 Swap"'));
  assert.ok(swapped.otherWeapons.some((w) => w.slotName === 'Weapon 1 Swap' && w.item.base));
  assert.ok(!swapped.items.some((i) => i.slot === 'weapon'));
});

test('the stage brings the tree jewels with their socket', () => {
  const j = stage.jewels.find((x) => x.nodeId === 7960);
  assert.equal(j.slotName, 'Jewel 7960');
  assert.ok(j.item.base);
});

test('gear slots: all worn slots, jewels last, no repeated key, free sockets added once', () => {
  const plain = gearSlots(stage);
  assert.equal(new Set(plain.map((s) => s.key)).size, plain.length);
  assert.ok(plain.every((s) => s.slotName));
  for (const n of ['Weapon 1', 'Helmet', 'Belt', 'Flask 1', 'Flask 2']) assert.ok(plain.some((s) => s.slotName === n), n);
  const more = gearSlots(stage, [
    { slot_name: 'Jewel 7960', node_id: 7960, is_jewel: true },
    { slot_name: 'Jewel 11', node_id: 11, is_jewel: true },
    { slot_name: 'Helmet', is_jewel: false },
  ]);
  assert.equal(more.length, plain.length + 1);
  assert.equal(more.at(-1).key, slotKey('Jewel 11', 11));
  assert.equal(more.at(-1).item, null);
});

test('no character: no slots; an empty character still shows every slot', () => {
  assert.deepEqual(gearSlots(null), []);
  const bare = gearSlots({ items: [], jewels: [] });
  assert.ok(bare.length >= 12 && bare.every((s) => s.item === null));
  assert.ok(!bare.some((s) => s.slot === 'ring3' || s.kind === 'charm'));
});

test('equipped item: implicits first', () => {
  const c = cardOfEquipped({ slot: 'belt', name: 'a', base: 'b', rarity: 'RARE', implicitCount: 1, mods: ['x', 'y'] });
  assert.equal(c.rarity, 'rare');
  assert.deepEqual(c.mods.map((m) => m.kind), ['implicit', 'explicit']);
});

test('listing: order and kind of each mod', () => {
  const m = (text, extra = {}) => ({ text, ...extra });
  const explicit = [m('a', { tier: 'P1' }), m('b', { fractured: true }), m('c', { desecrated: true }), m('d', { crafted: true })];
  const c = cardOfListing(
    { rarity: 'RARE', properties: [{ label: 'Armour', value: '10' }], enchant_mods: [m('e')], rune_mods: [m('r')], implicit_mods: [m('i')], explicit_mods: explicit },
    [{ label: 'Level', value: '80' }],
    ['Corrupted'],
  );
  assert.deepEqual(c.mods.map((x) => x.kind), ['enchant', 'rune', 'implicit', 'explicit', 'fractured', 'desecrated', 'crafted']);
  assert.equal(c.mods[3].tier, 'P1');
  assert.deepEqual(c.props.map((p) => p.label), ['Armour', 'Level']);
});

const it = (id, stat_value, dps_pct, ehp_pct, price_div) => ({ id, stat_value, dps_pct, ehp_pct, price_div });
const list = [it('a', 1, 5, 9, 1), it('b', 3, 2, 1, 1000), it('c', 2.95, 9, 0, null), it('d', 2.9, 1, 3, 2)];
const order = (mode) => sortListings(list, mode).map((x) => x.id).join('');
test('listing order in each mode, without changing the original', () => {
  assert.equal(order('statValue'), 'bcda');
  assert.equal(order('price'), 'adbc');
  assert.equal(order('dps'), 'cabd');
  assert.equal(order('ehp'), 'adbc');
  assert.equal(order('weight'), 'abcd');
  assert.equal(order('statValuePrice'), 'dbac');
  assert.equal(SORT_MODES.length, 6);
  assert.deepEqual(list.map((x) => x.id), ['a', 'b', 'c', 'd']);
});

test('a listing the character cannot wear goes last, except in the order of the site', () => {
  const blocked = list.map((x) => (x.id === 'b' ? { ...x, wear_warnings: [{ code: 'EQUIP_REQUIREMENT_NOT_MET', metric: 'strength' }] } : x));
  const ids = (mode) => sortListings(blocked, mode).map((x) => x.id).join('');
  assert.equal(ids('statValue'), 'cdab');
  assert.equal(ids('price'), 'adcb');
  assert.equal(ids('weight'), 'abcd');
});

test('a slot where no mod helps gets a plain message, in both languages', () => {
  assert.ok(PT_BR['pob.up.err.NO_MODS'] && EN['pob.up.err.NO_MODS']);
});

test('mods that could not be read get their own message, not "no mod helps"', () => {
  for (const texts of [PT_BR, EN]) {
    assert.ok(texts['pob.up.err.TYPE_MODS_FAILED']);
    assert.notEqual(texts['pob.up.err.TYPE_MODS_FAILED'], texts['pob.up.err.NO_MODS']);
  }
});

test('Comparar: anel novo procura o melhor espaço, e só a escolha do jogador fica', () => {
  const rings = [{ pob_slot: 'Ring 1' }, { pob_slot: 'Ring 2' }];
  assert.equal(keepsPickedSlot('Ring 1', 'Ring 1', rings), false);
  assert.equal(keepsPickedSlot('Ring 1', '', rings), true);
  assert.equal(keepsPickedSlot('Belt', '', rings), false);
});

test('Busca começa em qualquer moeda: a moeda da checagem de preço é só para mostrar', () => {
  const store = fs.readFileSync(path.join(root, 'renderer/src/web/upgrader/pob-upgrade.store.ts'), 'utf8');
  assert.match(store, /maxPriceType = signal\(''\)/);
  assert.doesNotMatch(store, /coreCurrency/);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Tela do Upgrader: ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
