// Estimated value of the price check (price-check/trade/price-estimate.ts).
// Usage: node --no-warnings scripts/test-price-estimate.mjs
import assert from 'node:assert/strict';
import { runner } from './item-fixtures.mjs';

const { estimatePrice } = await import('../renderer/src/web/price-check/trade/price-estimate.ts');
const { test, done } = runner('preço estimado');
const rows = (...divs) => divs.map((div, i) => ({ account: 's' + i, div, mine: false, gone: false }));

test('sem anúncio com preço: sem estimativa', () => {
  assert.equal(estimatePrice([], 0), null);
  assert.equal(estimatePrice(rows(null, null, 0, NaN), 4), null);
});

test('um anúncio só já mostra, com confiança baixa', () => {
  assert.deepEqual(estimatePrice(rows(2), 1), { low: 2, mid: 2, high: 2, n: 1, level: 'few' });
});

test('dois ou três vendedores: a faixa vai até o mais caro', () => {
  assert.equal(estimatePrice(rows(1, 100), 2).high, 100);
  assert.equal(estimatePrice(rows(1, 2, 9), 3).high, 9);
});

test('maioria sem valor conhecido: sem estimativa', () => {
  assert.equal(estimatePrice(rows(null, null, null, 5, 6), 50), null);
  assert.equal(estimatePrice(rows(null, 5, 6), 50).low, 5);
});

test('muitos anúncios próximos: confiança alta', () => {
  const e = estimatePrice(rows(1, 1, 1.1, 1.1, 1.2, 1.2, 1.3, 1.4, 1.5, 1.6), 300);
  assert.deepEqual([e.low, e.mid, e.high, e.level], [1, 1.2, 1.3, 'high']);
  assert.equal(estimatePrice(rows(1, 1, 1.1, 1.1, 1.2, 1.2, 1.3, 1.4), 8).level, 'mid', 'poucos no site');
});

test('preços muito diferentes: confiança baixa, com o motivo certo', () => {
  assert.equal(estimatePrice(rows(1, 2, 4, 7, 12, 20, 40, 80), 300).level, 'spread');
  assert.equal(estimatePrice(rows(1, 1.5, 2.5, 3.5, 4, 5), 300).level, 'mid');
});

test('anúncio isca fica de fora; dois vendedores no mesmo preço baixo contam', () => {
  assert.equal(estimatePrice(rows(0.1, 5, 5, 6, 6), 50).low, 5);
  assert.equal(estimatePrice(rows(0.01, 0.1, 5, 5, 6), 50).low, 5, 'duas iscas');
  assert.equal(estimatePrice(rows(1, 1, 5, 5, 6), 50).low, 1);
  assert.equal(estimatePrice(rows(1, 5, 6), 3).low, 1, 'poucos anúncios: nada é descartado');
});

test('os meus, os vendidos e o vendedor repetido não contam', () => {
  const list = rows(0.9, 1, 3, 3, 3);
  list[0].mine = true;
  list[1].gone = true;
  assert.deepEqual([estimatePrice(list, 50).low, estimatePrice(list, 50).n], [3, 3]);
  assert.equal(estimatePrice(rows(2, 2.1, 2.2, 5, 5).map((r, i) => ({ ...r, account: i < 3 ? 'x' : r.account })), 50).n, 3);
});

test('só os 10 mais baratos, em qualquer ordem', () => {
  const e = estimatePrice(rows(...Array.from({ length: 20 }, (_, i) => 20 - i)), 500);
  assert.deepEqual([e.low, e.mid, e.high, e.n], [1, 5, 7, 10]);
});
done();
