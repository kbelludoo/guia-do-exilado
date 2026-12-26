// Usage: npm run test:trade-requests
// Trade requests: whisper lines from the Client.txt, the trade site formats and the chat lines each button sends.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { parseWhisperLine, parseTradeMessage, parsePrice, buildCommand, fillLastWhisper } = require(path.join(root, 'main/src/trade/whisper-parse.cjs'));
const { parseLine } = require(path.join(root, 'main/src/host-files/log-watcher.cjs'));
const list = require(path.join(root, 'main/src/trade/request-list.cjs'));
const reqItem = require(path.join(root, 'main/src/trade/request-item.cjs'));
const view = await import(pathToFileURL(path.join(root, 'renderer/src/web/trade-requests/requests-view.ts')).href);
const guard = await import(pathToFileURL(path.join(root, 'renderer/src/web/ui/click-guard.ts')).href);

let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log('ok   ' + name);
  } catch (err) {
    failed++;
    console.log('FAIL ' + name + '\n     ' + err.message);
  }
}

const LINE = (rest) => `2026/12/20 20:15:33 123456 cffb0719 [INFO Client 1234] ${rest}`;
const ITEM = 'Hi, I would like to buy your Astramentis, Onyx Amulet listed for 8 divine in Standard (stash tab "Venda"; position: left 5, top 7)';

test('incoming whisper with and without guild', () => {
  assert.deepEqual(parseWhisperLine(LINE(`@From ShadowRanger_BR: ${ITEM}`)), { player: 'ShadowRanger_BR', guild: '', text: ITEM });
  assert.deepEqual(parseWhisperLine(LINE('@From <GDE> Lumen: oi')), { player: 'Lumen', guild: 'GDE', text: 'oi' });
});

test('log watcher turns a whisper into a whisper event', () => {
  const ev = parseLine(LINE('@From Lumen: oi'));
  assert.equal(ev.type, 'whisper');
  assert.equal(ev.player, 'Lumen');
  assert.equal(ev.time, '2026/12/20 20:15:33');
});

test('our own whispers, party and global chat are not requests', () => {
  for (const rest of [`@To Lumen: ${ITEM}`, `%Lumen: ${ITEM}`, `#Lumen: ${ITEM}`, `$Lumen: ${ITEM}`, `: Lumen (Monk) is now level 5`]) {
    assert.equal(parseWhisperLine(LINE(rest)), null, rest);
  }
});

test('a chat text typing "] @From" is not a whisper', () => {
  assert.equal(parseWhisperLine(LINE(`#Lumen: ] @From Fake: ${ITEM}`)), null);
});

test('names with spaces or symbols are refused', () => {
  assert.equal(parseWhisperLine(LINE('@From Bad/Name: oi')), null);
  assert.equal(parseWhisperLine(LINE('@From X: oi')), null);
});

test('item whisper (English)', () => {
  const r = parseTradeMessage(ITEM + ' faz por 7?');
  assert.equal(r.kind, 'item');
  assert.equal(r.checked, true);
  assert.equal(r.item, 'Astramentis, Onyx Amulet');
  assert.deepEqual(r.price, { amount: 8, currency: 'divine' });
  assert.equal(r.league, 'Standard');
  assert.equal(r.tab, 'Venda');
  assert.equal(r.left, 5);
  assert.equal(r.top, 7);
  assert.equal(r.note, 'faz por 7?');
});

test('item whisper with a decimal price and a league with spaces', () => {
  const r = parseTradeMessage('Hi, I would like to buy your Tabula Rasa listed for 1.5 exalted in Fate of the Vaal (stash tab "~price 1.5 exalted"; position: left 12, top 1)');
  assert.deepEqual(r.price, { amount: 1.5, currency: 'exalted' });
  assert.equal(r.league, 'Fate of the Vaal');
  assert.equal(r.tab, '~price 1.5 exalted');
  assert.equal(r.note, '');
});

test('item whisper without a price', () => {
  const r = parseTradeMessage('Hi, I would like to buy your Tabula Rasa in Standard (stash tab "Q1"; position: left 1, top 2)');
  assert.equal(r.item, 'Tabula Rasa');
  assert.equal(r.price, null);
  assert.equal(r.priceText, '');
  assert.equal(r.top, 2);
});

test('bulk whisper (English)', () => {
  const r = parseTradeMessage("Hi, I'd like to buy your 40 Exalted Orb for my 1 Divine Orb in Standard. thanks.");
  assert.equal(r.kind, 'bulk');
  assert.equal(r.item, '40 Exalted Orb');
  assert.deepEqual(r.price, { amount: 1, currency: 'Divine Orb' });
  assert.equal(r.league, 'Standard');
  assert.equal(r.note, 'thanks.');
  assert.equal(r.left, null);
});

// Shapes copied from a real PoE 2 Client.txt (names changed): bulk whispers end at the league, with no period.
test('bulk whisper as the game writes it (no period at the end)', () => {
  const ev = parseWhisperLine(LINE("@From Comprador: Hi, I'd like to buy your 1 Esh's Catalyst for my 1 Exalted Orb in Fate of the Vaal"));
  const r = parseTradeMessage(ev.text);
  assert.equal(r.kind, 'bulk');
  assert.equal(r.item, "1 Esh's Catalyst");
  assert.deepEqual(r.price, { amount: 1, currency: 'Exalted Orb' });
  assert.equal(r.league, 'Fate of the Vaal');
  assert.equal(r.note, '');
});

test('names with combining marks (Thai) are read', () => {
  const ev = parseWhisperLine(LINE(`@From ไม่หมีก็หมา: ${ITEM}`));
  assert.equal(ev?.player, 'ไม่หมีก็หมา');
  assert.equal(buildCommand('invite', 'ไม่หมีก็หมา'), '/invite ไม่หมีก็หมา');
  assert.equal(parseWhisperLine(LINE(`@From ไม่ หมี: ${ITEM}`)), null, 'espaço continua recusado');
});

test('Portuguese whisper copied from a real log', () => {
  const real = parseTradeMessage('Olá, eu gostaria de comprar seu Penacho Gigante, Arco Belicista listado por 1 exalted na Conquerors of Wraeclast (aba do baú: "~price 1 exalted"; posição: esquerda 22, topo 13)');
  assert.deepEqual([real?.item, real?.price, real?.league, real?.tab, real?.left, real?.top, real?.checked], ['Penacho Gigante, Arco Belicista', { amount: 1, currency: 'exalted' }, 'Conquerors of Wraeclast', '~price 1 exalted', 22, 13, true]);
  assert.deepEqual(parseWhisperLine(LINE('@De Lumen: oi')), { player: 'Lumen', guild: '', text: 'oi' });
});

test('Portuguese shapes never seen in a real log are read but marked as not confirmed', () => {
  const free = parseTradeMessage('Olá, eu gostaria de comprar seu Tabula Rasa na Standard (aba do baú: "Venda"; posição: esquerda 2, topo 4)');
  assert.deepEqual([free?.item, free?.price, free?.league, free?.checked], ['Tabula Rasa', null, 'Standard', false]);
  const r = parseTradeMessage('Olá, eu gostaria de comprar o seu item Tabula Rasa listado por 3 divine na Standard (aba do baú: "Venda"; posição: esquerda 2, topo 4)');
  assert.equal(r.lang, 'pt');
  assert.equal(r.checked, false);
  assert.equal(r.item, 'Tabula Rasa');
  assert.equal(r.left, 2);
});

test('plain chat is not a request', () => {
  for (const t of ['oi, ainda tem?', 'Hi, I would like to buy your', '']) assert.equal(parseTradeMessage(t), null, t);
});

test('price text', () => {
  assert.deepEqual(parsePrice('2,5 chaos'), { amount: 2.5, currency: 'chaos' });
  assert.equal(parsePrice('divine'), null);
});

test('one button = one chat line', () => {
  assert.equal(buildCommand('invite', 'Lumen'), '/invite Lumen');
  assert.equal(buildCommand('trade', 'Lumen'), '/tradewith Lumen');
  assert.equal(buildCommand('kick', 'Lumen'), '/kick Lumen');
  assert.equal(buildCommand('hideout', 'Lumen'), '/hideout Lumen');
  assert.equal(buildCommand('wait', 'Lumen', 'um minuto'), '@Lumen um minuto');
  assert.equal(buildCommand('thanks', 'Lumen', 'valeu\n/kick Fulano'), '@Lumen valeu/kick Fulano');
});

test('bad names, empty replies and unknown actions send nothing', () => {
  assert.equal(buildCommand('invite', 'Lu men'), null);
  assert.equal(buildCommand('invite', ''), null);
  assert.equal(buildCommand('thanks', 'Lumen', '   '), null);
  assert.equal(buildCommand('sold', 'Lumen'), null);
  assert.equal(buildCommand('exit', 'Lumen'), null);
});

test('macros with {last}', () => {
  assert.equal(fillLastWhisper('/invite {last}', 'Lumen'), '/invite Lumen');
  assert.equal(fillLastWhisper('/invite {last}', ''), null);
  assert.equal(fillLastWhisper('/hideout', ''), '/hideout');
});

test('hotkeys answer the last buyer; {last} keeps whoever whispered last', () => {
  let last = { any: '', trade: '' };
  last = list.noteWhisper(last, 'Buyer', true);
  last = list.noteWhisper(last, 'Friend', false);
  assert.equal(last.trade, 'Buyer');
  assert.equal(last.any, 'Friend');
  last = list.noteWhisper(last, 'Buyer2', true);
  assert.deepEqual(last, { any: 'Buyer2', trade: 'Buyer2' });
});

test('a repeated whisper refreshes the request instead of adding one', () => {
  let n = 0;
  const id = () => `r${++n}`;
  const a = list.addRequest([], { player: 'Lumen', item: 'Tabula Rasa' }, 0, id);
  const b = list.addRequest(a.list, { player: 'Lumen', item: 'Tabula Rasa' }, 60_000, id);
  assert.equal(a.isNew, true);
  assert.equal(b.isNew, false);
  assert.equal(b.list.length, 1);
  assert.equal(b.list[0].id, 'r1');
  assert.equal(b.list[0].at, 60_000);
});

test('the same buyer asking for two items with the same name makes two requests', () => {
  let n = 0;
  const id = () => `r${++n}`;
  const at = (left, top) => ({ player: 'Lumen', item: 'Waystone (Tier 15)', tab: 'mapas', left, top });
  const a = list.addRequest([], at(1, 1), 0, id);
  const b = list.addRequest(a.list, at(2, 1), 5000, id);
  const c = list.addRequest(b.list, at(1, 1), 9000, id);
  assert.deepEqual([a.isNew, b.isNew, c.isNew], [true, true, false]);
  assert.deepEqual(c.list.map((r) => [r.id, r.left]), [['r1', 1], ['r2', 2]]);
  const repriced = list.addRequest(c.list, { ...at(1, 1), priceText: '3 divine' }, 12_000, id);
  assert.deepEqual([repriced.isNew, repriced.list[0].priceText], [false, '3 divine'], 'same place, new price: the same sale');
  // A bulk whisper has no place: the amount, part of the item, tells two apart.
  const bulk = (n, priceText) => ({ player: 'Lumen', item: `${n} Exalted Orb`, tab: '', left: null, top: null, priceText });
  const d = list.addRequest([], bulk(40, '10 Chaos Orb'), 0, id);
  assert.equal(list.addRequest(d.list, bulk(80, '20 Chaos Orb'), 1000, id).isNew, true);
  const offer = list.addRequest(d.list, bulk(40, '12 Chaos Orb'), 1000, id);
  assert.deepEqual([offer.isNew, offer.list.length, offer.list[0].priceText], [false, 1, '12 Chaos Orb'], 'same amount, new price: the same sale');
});

test('a buyer who asks for many items never pushes the others out', () => {
  let n = 0;
  const id = () => `r${++n}`;
  let reqs = [];
  const ask = (player, left) => (reqs = list.addRequest(reqs, { player, item: 'Waystone (Tier 15)', tab: 'mapas', left, top: 1 }, n * 1000, id).list);
  ask('Ana', 1);
  ask('Beto', 2);
  for (let i = 0; i < 12; i++) ask('Caio', 10 + i);
  assert.equal(reqs.length, list.MAX_REQUESTS);
  assert.deepEqual(['Ana', 'Beto'].map((p) => reqs.some((r) => r.player === p)), [true, true]);
  assert.equal(reqs[0].left, 21, 'the newest one is always there');
  assert.deepEqual(reqs.map((r) => r.at), reqs.map((r) => r.at).sort((a, b) => b - a), 'newest first');
});

test('old requests expire even without new whispers', () => {
  const H = list.EXPIRE_MS;
  const reqs = [{ id: 'a', at: 10_000 }, { id: 'b', at: 0 }];
  assert.equal(list.msUntilExpiry([], 0), null, 'empty card: no timer');
  assert.equal(list.msUntilExpiry(reqs, 0), H, 'timer waits for the oldest one');
  assert.equal(list.msUntilExpiry(reqs, H + 5), 0);
  assert.deepEqual(list.pruneExpired(reqs, H).map((r) => r.id), ['a']);
  assert.deepEqual(list.pruneExpired(reqs, H + 10_000), []);
  // A new whisper also drops the expired ones and keeps at most MAX_REQUESTS.
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `o${i}`, player: `P${i}x`, item: 'x', at: H + i }));
  const r = list.addRequest([...many, { id: 'old', player: 'Old', item: 'y', at: 0 }], { player: 'New', item: 'z' }, H + 20, () => 'n1');
  assert.equal(r.list.length, list.MAX_REQUESTS);
  assert.equal(r.list[0].id, 'n1');
  assert.ok(!r.list.some((q) => q.id === 'old'));
});

test('currency image from trade ids and full names', () => {
  const names = { 'divine orb': 'icons/ninja/currency-divine.png', 'exalted orb': 'icons/ninja/currency-exalted.png', 'orb of alchemy': 'icons/ninja/currency-alch.png' };
  const lookup = (n) => names[n] ?? '';
  assert.equal(view.currencyIcon('divine', lookup), 'icons/ninja/currency-divine.png');
  assert.equal(view.currencyIcon('Divine Orb', lookup), 'icons/ninja/currency-divine.png');
  assert.equal(view.currencyIcon('alch', lookup), 'icons/ninja/currency-alch.png');
  // Names not loaded yet: known ids still find their file.
  assert.equal(view.currencyIcon('chaos', () => ''), 'icons/ninja/currency-chaos.png');
  assert.equal(view.currencyIcon('Chaos Orb', () => ''), 'icons/ninja/currency-chaos.png');
  assert.equal(view.currencyIcon('mystery coin', () => ''), '');
});

test('age of a request', () => {
  assert.deepEqual(view.ageLabel(1000, 1000 + 20_000), { key: 'treq.age.now', n: 0 });
  assert.deepEqual(view.ageLabel(0, 5 * 60_000), { key: 'treq.age.min', n: 5 });
  assert.deepEqual(view.ageLabel(0, 130 * 60_000), { key: 'treq.age.h', n: 2 });
});

test('name, base and amount of a request', () => {
  assert.deepEqual(view.splitTitle('Grim Reach, Warmonger Bow'), ['Grim Reach', 'Warmonger Bow']);
  assert.deepEqual(view.splitTitle('Tabula Rasa'), ['Tabula Rasa']);
  assert.equal(view.bulkName('40 Exalted Orb'), 'Exalted Orb');
  assert.equal(view.bulkName('1,200 x Chaos Orb'), 'Chaos Orb');
  assert.equal(view.bulkName('Exalted Orb'), 'Exalted Orb');
});

test('the buttons open on the row under the mouse, then the last used, then the newest', () => {
  const ids = ['c', 'b', 'a'];
  assert.equal(view.openRow(ids, 'b', 'a'), 'b');
  assert.equal(view.openRow(ids, '', 'a'), 'a');
  assert.equal(view.openRow(ids, 'gone', 'gone'), 'c');
  assert.equal(view.openRow([], 'b', 'a'), '');
});

test('the picture of an item from a Portuguese whisper', () => {
  const names = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/names-pt.json'), 'utf8'));
  const bases = view.byPortuguese(names.bases);
  assert.equal(view.englishBase('Arco Belicista', bases), 'Warmonger Bow');
  assert.equal(view.englishBase('Arco Belicista Cruel', bases), 'Warmonger Bow');
  assert.equal(view.englishBase('Coisa que não existe', bases), 'Coisa que não existe');
  assert.equal(view.byPortuguese(names.uniques).get('tabula rasa'), 'Tabula Rasa');
});

test('a click right after the list slid under a still mouse sends nothing', () => {
  const opened = { x: 100, y: 200, at: 1000 };
  assert.equal(guard.clickMeant(opened, { x: 101, y: 201, at: 1200 }), false);
  assert.equal(guard.clickMeant(opened, { x: 130, y: 215, at: 1200 }), true);
  assert.equal(guard.clickMeant(opened, { x: 130, y: 215, at: 1050 }), false);
  assert.equal(guard.clickMeant(opened, { x: 100, y: 200, at: 1700 }), true);
  assert.equal(guard.clickMeant(null, { x: 1, y: 1, at: 1 }), true);
});

// --- hover box: the seller's own listing ---
const REQ = { kind: 'item', item: 'Grim Reach, Warmonger Bow', league: 'Standard', tab: '~price 1 exalted', left: 22, top: 17 };
const row = (name, tab, x, y) => ({ id: name + x, item: { name, typeLine: 'Warmonger Bow' }, listing: { stash: { name: tab, x, y } } });

await test('item text splits into name and base', () => {
  assert.deepEqual(reqItem.splitItem('Grim Reach, Warmonger Bow'), { name: 'Grim Reach', type: 'Warmonger Bow' });
  assert.deepEqual(reqItem.splitItem('Warmonger Bow'), { name: '', type: 'Warmonger Bow' });
});

await test('search asks by base and account only', () => {
  const q = reqItem.buildItemQuery(reqItem.searchTypes(REQ)[0], 'Seller#1234');
  assert.equal(q.query.type, 'Warmonger Bow');
  assert.equal(q.query.name, undefined);
  assert.equal(q.query.filters.trade_filters.filters.account.input, 'Seller#1234');
});

await test('search type: magic items, coins and Portuguese names give the English base', () => {
  const bases = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/names-pt.json'), 'utf8')).bases;
  const type = (item, lang = 'en') => reqItem.searchTypes({ item, lang }, bases).join(' | ');
  assert.equal(type('Cruel Obliterator Bow of Unmaking'), 'Obliterator Bow');
  assert.equal(type('Virile Sapphire Ring of Tzteosh'), 'Sapphire Ring');
  assert.equal(type("Prospero's Coin - Unbound Avatar"), "Prospero's Coin");
  assert.equal(type('Penacho Gigante, Arco Belicista', 'pt'), 'Warmonger Bow');
  assert.equal(type('Moeda de Prospero  - Lidere a Cruzada', 'pt'), "Prospero's Coin");
  assert.equal(type('Something New'), 'Something New');
  assert.equal(type('Nome Raro, Cota de Malha', 'pt').split(' | ').sort().join(' | '), 'Chain Mail | Ring Mail');
});

await test('listing match: stash tab and position (whisper counts from 1)', () => {
  const rows = [row('Rage Reach', '~price 1 exalted', 19, 16), row('Grim Reach', 'other', 21, 16), row('Grim Reach', '~price 1 exalted', 21, 16)];
  assert.equal(reqItem.pickListing(rows, REQ), rows[2]);
});

await test('listing match: name in the tab, single listing, or nothing when unsure', () => {
  const moved = [row('Rage Reach', '~price 1 exalted', 1, 1), row('Grim Reach', '~price 1 exalted', 5, 5)];
  assert.equal(reqItem.pickListing(moved, REQ).item.name, 'Grim Reach');
  const one = [row('Other Name', '~price 1 exalted', 3, 3)];
  assert.equal(reqItem.pickListing(one, REQ), one[0]);
  const two = [row('A', '~price 1 exalted', 3, 3), row('B', '~price 1 exalted', 4, 4)];
  assert.equal(reqItem.pickListing(two, REQ), null);
  assert.equal(reqItem.pickListing([row('Grim Reach', 'elsewhere', 21, 16)], REQ), null);
  assert.equal(reqItem.pickListing(null, REQ), null);
});

function fakeTrade(rows) {
  const calls = [];
  return {
    calls,
    search: async (league, query, opts) => (calls.push(['search', league, opts]), { id: 'Q1', result: rows.map((r) => r.id) }),
    fetchListings: async (ids, queryId, opts) => (calls.push(['fetch', ids.length, queryId, opts]), rows),
  };
}

await test('reading: one search and one fetch, with slots kept for Ctrl+D', async () => {
  const trade = fakeTrade([row('Grim Reach', '~price 1 exalted', 21, 16)]);
  const res = await reqItem.readRequestItem({ trade, req: REQ, account: 'Seller#1234' });
  assert.equal(res.ok, true);
  assert.equal(res.item.name, 'Grim Reach');
  assert.deepEqual(trade.calls.map((c) => c[0]), ['search', 'fetch']);
  assert.equal(trade.calls[0][1], 'Standard');
  assert.ok(trade.calls[0][2].reserve >= 1);
  assert.equal(trade.calls[0][2].anonRetry, false);
});

await test('reading: a Portuguese name of two bases tries the second one', async () => {
  const bases = { 'Chain Mail': 'Cota de Malha', 'Ring Mail': 'Cota de Malha' };
  const asked = [];
  const trade = {
    search: async (_l, q) => (asked.push(q.query.type), { id: 'Q', result: q.query.type === 'Ring Mail' ? ['a'] : [] }),
    fetchListings: async () => [row('Nome Raro', '~price 1 exalted', 21, 16)],
  };
  const res = await reqItem.readRequestItem({ trade, req: { ...REQ, lang: 'pt', item: 'Nome Raro, Cota de Malha' }, account: 'Seller#1234', bases });
  assert.equal(res.ok, true);
  assert.deepEqual(asked, ['Chain Mail', 'Ring Mail']);
});

await test('reading: no account or a bulk request sends nothing', async () => {
  const trade = fakeTrade([]);
  assert.deepEqual(await reqItem.readRequestItem({ trade, req: REQ, account: '' }), { ok: false, error: 'account' });
  assert.deepEqual(await reqItem.readRequestItem({ trade, req: { ...REQ, kind: 'bulk' }, account: 'Seller#1234' }), { ok: false, error: 'not-found' });
  assert.equal(trade.calls.length, 0);
});

await test('reading: no result means no fetch', async () => {
  const trade = fakeTrade([]);
  assert.deepEqual(await reqItem.readRequestItem({ trade, req: REQ, account: 'Seller#1234' }), { ok: false, error: 'not-found' });
  assert.deepEqual(trade.calls.map((c) => c[0]), ['search']);
});

await test('cache: one load per request, errors kept, gone requests dropped', async () => {
  let loads = 0;
  const cache = reqItem.createItemCache(async (fail) => {
    loads++;
    if (fail) throw new Error('429');
    return { ok: true, item: { name: 'x' } };
  });
  const [a, b] = await Promise.all([cache.get('r1', false), cache.get('r1', false)]);
  assert.equal(a, b);
  assert.equal(loads, 1);
  assert.deepEqual(await cache.get('r2', true), { ok: false, error: 'failed' });
  assert.deepEqual(await cache.get('r2', false), { ok: false, error: 'failed' });
  assert.equal(loads, 2);
  cache.keep(['r2']);
  assert.equal(cache.size(), 1);
  await cache.get('r1', false);
  assert.equal(loads, 3);
});

if (failed) {
  console.log(`\n${failed} teste(s) falharam.`);
  process.exit(1);
}
console.log('\nPedidos de compra: tudo certo.');
