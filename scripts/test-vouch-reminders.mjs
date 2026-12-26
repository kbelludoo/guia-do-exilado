// Usage: npm run test:vouch-reminders
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const r = require('../main/src/services/vouch-reminders.cjs');
const { REMIND_AFTER_MS, cardFor, dueReminders } = await import('../renderer/src/web/services/vouch-due.ts');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 24, 12);
const ask = (id, character, ago, o = {}) => ({ id, character, title: 'Arbiter of Ash', qty: null, kind: 'service', createdAt: NOW - ago, canVouch: false, vouched: false, ...o });
const ids = (s, now = NOW) => r.open(s, now).map((x) => x.id);

let checked = 0;
let errors = 0;
function test(name, fn) {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
}

test('pedido novo entra uma vez só, com a categoria', () => {
  const s = r.add(r.EMPTY, ask(1, 'Brasa', 0), 'boss', NOW);
  assert.deepEqual(r.open(s, NOW), [{ id: 1, character: 'Brasa', title: 'Arbiter of Ash', type: 'boss', askedAt: NOW, until: NOW + 14 * DAY }]);
  assert.equal(r.add(s, ask(1, 'Brasa', 0), 'boss', NOW), s);
  assert.equal(r.add(s, null, 'boss', NOW), s);
  assert.deepEqual(r.EMPTY.items, []);
});

test('"não aconteceu" não volta nem com o histórico', () => {
  const s = r.dismiss(r.add(r.EMPTY, ask(1, 'Brasa', HOUR), 'boss', NOW), 1);
  assert.deepEqual(ids(r.sync(s, [ask(1, 'Brasa', HOUR)], NOW)), []);
  assert.deepEqual(ids(r.clean(JSON.parse(JSON.stringify(s)), NOW)), []);
});

test('histórico traz o que foi pedido no Discord e tira o avaliado lá', () => {
  const s = r.sync(r.add(r.EMPTY, ask(1, 'Brasa', HOUR), 'boss', NOW), [ask(1, 'Brasa', HOUR, { vouched: true }), ask(2, 'Martelo', 2 * HOUR)], NOW);
  assert.deepEqual(ids(s), [2]);
  assert.deepEqual(r.sync(s, [ask(1, 'Brasa', HOUR, { vouched: true }), ask(2, 'Martelo', 2 * HOUR)], NOW + HOUR), s);
});

test('avaliou: os outros pedidos da mesma pessoa saem, e novos não entram por 30 dias', () => {
  let s = [ask(1, 'Brasa', HOUR), ask(2, 'Brasa', 3 * HOUR), ask(3, 'Martelo', HOUR)].reduce((acc, x) => r.add(acc, x, '', NOW), r.EMPTY);
  s = r.finish(s, 1, '', NOW);
  assert.deepEqual(ids(s), [3]);
  assert.deepEqual(ids(r.add(s, ask(4, 'Brasa', 0), '', NOW)), [3]);
  const later = NOW + 31 * DAY;
  assert.deepEqual(ids(r.add(r.clean(s, later), { ...ask(5, 'Brasa', 0), createdAt: later }, '', later), later), [5]);
});

test('some depois de 14 dias', () => {
  const s = r.add(r.EMPTY, ask(1, 'Brasa', 0), '', NOW);
  assert.deepEqual(ids(s, NOW + 14 * DAY - 1), [1]);
  assert.deepEqual(ids(s, NOW + 14 * DAY), []);
  assert.deepEqual(r.clean(s, NOW + 14 * DAY).items, []);
});

test('outra conta do Discord começa vazia', () => {
  const s = r.signIn(r.add(r.EMPTY, ask(1, 'Brasa', 0), '', NOW), '111');
  assert.deepEqual(ids(s), [1]);
  assert.equal(r.signIn(s, '111'), s);
  assert.equal(r.signIn(s, ''), s);
  const other = r.signIn(r.signOut(s), '222');
  assert.deepEqual(ids(other), []);
  assert.deepEqual(ids(r.signIn(other, '111')), [1]);
});

test('sair da conta esconde, e o "não aconteceu" e o avaliado continuam valendo ao voltar', () => {
  let s = [ask(1, 'Brasa', HOUR), ask(2, 'Martelo', HOUR), ask(3, 'Noturno', HOUR)].reduce((acc, x) => r.add(acc, x, '', NOW), r.signIn(r.EMPTY, '111'));
  s = r.signOut(r.finish(r.dismiss(s, 1), 2, '', NOW));
  assert.deepEqual(ids(s), []);
  assert.equal(r.signOut(s), s);
  s = r.signIn(r.clean(JSON.parse(JSON.stringify(s)), NOW), '111');
  s = r.sync(s, [ask(1, 'Brasa', HOUR), ask(3, 'Noturno', HOUR), ask(4, 'Martelo', HOUR)], NOW);
  assert.deepEqual(ids(s), [3]);
});

test('pedir de novo depois do "não aconteceu" volta a lembrar, contando de agora', () => {
  const s = r.dismiss(r.add(r.EMPTY, ask(1, 'Brasa', 3 * HOUR), 'boss', NOW), 1);
  const [again] = r.open(r.ask(s, ask(1, 'Brasa', 3 * HOUR), 'boss', NOW), NOW);
  assert.equal(again.askedAt, NOW);
  assert.equal(again.until, NOW - 3 * HOUR + 14 * DAY);
  const rated = r.finish(s, 1, '', NOW);
  assert.deepEqual(ids(r.ask(rated, ask(1, 'Brasa', 3 * HOUR), 'boss', NOW)), []);
});

test('arquivo estragado ou editado não derruba nada', () => {
  for (const bad of [null, 5, [], {}, { items: 'x', rated: 3 }, { items: [null, { id: 'a' }, { id: 1 }, { id: 2, character: 'Brasa', createdAt: 'ontem' }] }]) assert.deepEqual(ids(r.clean(bad, NOW)), []);
  // Computer clock behind the server: never in the future.
  assert.equal(r.clean({ items: [{ id: 1, character: 'Brasa', createdAt: NOW + DAY }] }, NOW).items[0].createdAt, NOW);
});

test('avisa uma hora depois, o mais novo primeiro', () => {
  const list = [REMIND_AFTER_MS - 1, DAY, REMIND_AFTER_MS, 14 * DAY].map((ago, i) => ({ id: i + 1, askedAt: NOW - ago, until: NOW - ago + 14 * DAY }));
  assert.deepEqual(dueReminders(list, NOW).map((x) => x.id), [3, 2]);
  assert.deepEqual(dueReminders(list, NOW + 1).map((x) => x.id), [1, 3, 2]);
});

test('um cartão por vez, sem trocar o que o jogador está avaliando', () => {
  const [a, b, c] = [1, 2, 3].map((id) => ({ id }));
  assert.equal(cardFor([a, b, c], 0), a);
  assert.equal(cardFor([c, a, b], 1), a);
  assert.equal(cardFor([c, b], 1), c);
  assert.equal(cardFor([], 1), undefined);
});

test('relógio do PC errado: vale o do servidor', () => {
  const at = (ms) => new Date(ms).toUTCString();
  assert.equal(r.skewOf(at(NOW), NOW + 3 * HOUR), -3 * HOUR);
  assert.equal(r.skewOf(at(NOW), NOW - 2 * DAY), 2 * DAY);
  assert.equal(r.skewOf(at(NOW), NOW + 3000), 0);
  for (const bad of [null, '', 'ontem']) assert.equal(r.skewOf(bad, NOW), null);
  // PC three hours ahead: asked ten minutes ago, so it is not time yet; and the page gets the time in its own clock.
  const pc = NOW + 3 * HOUR;
  const s = r.withSkew(r.add(r.EMPTY, ask(1, 'Brasa', HOUR / 6), 'boss', NOW), -3 * HOUR);
  const [shown] = r.forPc(s, pc);
  assert.equal(pc - shown.askedAt, HOUR / 6);
  assert.equal(shown.until - pc, 14 * DAY - HOUR / 6);
  assert.deepEqual(dueReminders([shown], pc), []);
  assert.equal(r.withSkew(s, -3 * HOUR), s);
  assert.equal(r.withSkew(s, null), s);
  // Restart before any reply of the server: the file remembers it.
  assert.deepEqual(r.forPc(r.load(JSON.parse(JSON.stringify(s)), pc), pc), [shown]);
  // Clock fixed while the app was closed: the old difference neither drops nor moves the purchase.
  for (const old of [13 * DAY, -5 * HOUR]) {
    const saved = JSON.parse(JSON.stringify(r.withSkew(r.add(r.EMPTY, ask(1, 'Brasa', 2 * DAY), '', NOW), old)));
    const back = r.withSkew(r.load(saved, NOW), 0);
    assert.equal(r.forPc(back, NOW)[0]?.askedAt, NOW - 2 * DAY);
  }
  // PC behind: a new request is not in the future.
  assert.equal(r.forPc(r.withSkew(r.add(r.EMPTY, ask(1, 'Brasa', 0), '', NOW), 2 * DAY), NOW - 2 * DAY)[0].askedAt, NOW - 2 * DAY);
});

console.log(errors ? `\n${errors} de ${checked} teste(s) falharam.` : `lembretes de avaliação: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
