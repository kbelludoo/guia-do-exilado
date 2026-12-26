// Item header of the price check (price-check/header/item-head.ts) and the divine column of the exchange table.
// Usage: node --no-warnings scripts/test-price-head.mjs
import assert from 'node:assert/strict';
import { runner } from './item-fixtures.mjs';

const { itemHead } = await import('../renderer/src/web/price-check/header/item-head.ts');
const { divText } = await import('../renderer/src/web/price-check/trade/listing-rows.ts');
const { test, done } = runner('topo do price check');

const plan = (over) => ({ title: '', subtitle: '', rarity: 'Rare', categoryLabel: 'Glove', fixedLabel: '', isWaystone: false, unique: null, gem: null, bulk: null, ...over });

test('raro: nome do item em cima e a base embaixo', () => {
  assert.deepEqual(itemHead(plan({ title: 'Doom Grasp', subtitle: 'Secured Wraps' }), 'Doom Grasp'), { name: 'Doom Grasp', base: 'Secured Wraps', tone: 'rare' });
});

test('único: nome do único e o tipo; a base fica no filtro', () => {
  const p = plan({ title: 'Headhunter', subtitle: 'Heavy Belt', rarity: 'Unique', categoryLabel: 'Belt', unique: { name: 'Headhunter', type: 'Heavy Belt' } });
  assert.deepEqual(itemHead(p, 'Headhunter'), { name: 'Headhunter', base: 'Belt', tone: 'unique' });
});

test('único não identificado: sem nome conhecido, mostra o que o item traz', () => {
  assert.deepEqual(itemHead(plan({ title: 'Heavy Belt', rarity: 'Unique' }), ''), { name: 'Heavy Belt', base: '', tone: 'unique' });
});

test('waystone rara: nome próprio e o tier; normal: só o tier', () => {
  const w = { title: 'Waystone (Tier 15)', isWaystone: true, categoryLabel: 'Waystone' };
  assert.deepEqual(itemHead(plan(w), 'Stained Charge'), { name: 'Stained Charge', base: 'Waystone (Tier 15)', tone: 'rare' });
  assert.deepEqual(itemHead(plan({ ...w, rarity: 'Normal' }), 'Waystone (Tier 15)'), { name: 'Waystone (Tier 15)', base: '', tone: 'normal' });
  assert.deepEqual(itemHead(plan(w), ''), { name: 'Waystone (Tier 15)', base: '', tone: 'rare' });
});

test('gema e moeda têm cor própria', () => {
  assert.deepEqual(itemHead(plan({ title: 'Fireball', rarity: 'Gem', gem: 'Fireball', fixedLabel: 'Skill Gem' }), 'Fireball'), { name: 'Fireball', base: 'Skill Gem', tone: 'gem' });
  const orb = plan({ title: 'Orb of Annulment', rarity: 'Currency', categoryLabel: 'Stackable Currency', bulk: { text: 'Orb of Annulment' } });
  assert.deepEqual(itemHead(orb, 'Orb of Annulment'), { name: 'Orb of Annulment', base: 'Stackable Currency', tone: 'currency' });
  assert.equal(itemHead({ ...orb, rarity: 'Gem' }, '').tone, 'gem', 'gema de linhagem vendida no câmbio');
});

test('raridade desconhecida usa a cor neutra', () => {
  assert.equal(itemHead(plan({ title: 'X', rarity: 'Quest' }), 'X').tone, 'normal');
});

test('preço em divine: valor pequeno não vira zero', () => {
  assert.equal(divText(0.4293, 'pt'), '0,43');
  assert.equal(divText(1, 'pt'), '1');
  assert.equal(divText(12.34, 'en'), '12.3');
  assert.equal(divText(1234.5, 'en'), '1,235');
  assert.equal(divText(0.00206, 'pt'), '0,0021');
  assert.equal(divText(0.0004, 'pt'), '<0,001');
  assert.equal(divText(null, 'pt'), '—');
  assert.equal(divText(0, 'pt'), '—');
});

done();
