// Usage: npm run test:upgrade
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { TradeClient, TradeError } = require('../main/src/trade/trade.cjs');

let errors = 0;
let checked = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const weightBody = (min = 10, n = 3) => ({
  query: { stats: [{ type: 'weight', value: { min }, filters: Array.from({ length: n }, (_, i) => ({ id: `explicit.s${i}`, value: { weight: n - i } })) }] },
  sort: { 'statgroup.0': 'desc' },
});
const countBody = (min = 3) => ({ query: { stats: [{ type: 'count', value: { min }, filters: [{ id: 'explicit.a' }, { id: 'explicit.b' }, { id: 'explicit.c' }] }] } });
const listing = (id, sum = 0) => ({ id, item: { pseudoMods: [`Sum: ${sum}`] } });

function fakeClient(site) {
  const c = Object.create(TradeClient.prototype);
  c.log = () => {};
  c.searches = [];
  c.search = async (_league, body, opts) => {
    c.searches.push({ body: structuredClone(body), anon: !!opts.forceAnonymous });
    return site(body, !!opts.forceAnonymous);
  };
  c.fetchListings = async (ids) => ids.map((id) => listing(id, 50));
  return c;
}
const ids = (n, prefix = 'x') => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

await test('sem login: usa a busca simples e baixa as páginas pedidas', async () => {
  const c = fakeClient(() => ({ id: 'q1', total: 80, result: ids(80) }));
  const r = await c.searchUpgradesPaginated({ league: 'Standard', postBody: weightBody(), anonymousPostBody: countBody(), fetchPages: 3 });
  assert.equal(c.searches[0].anon, true);
  assert.equal(c.searches[0].body.query.stats[0].type, 'count');
  assert.equal(r.items.length, 30);
  assert.equal(r.usedAnonymousFallback, true);
  assert.equal(r.authenticated, false);
});

await test('poucos anúncios com peso: a nota mínima cai pela metade', async () => {
  const c = fakeClient((body) => {
    const min = body.query.stats[0].value.min;
    return min >= 10 ? { id: 'a', total: 5, result: ids(5) } : { id: 'b', total: 200, result: ids(200) };
  });
  const r = await c._adjustUpgradeWeight('Standard', { res: { id: 'a', total: 5, result: ids(5) }, body: weightBody(10) }, 100, false, false);
  assert.equal(r.body.query.stats[0].value.min, 5);
  assert.equal(r.res.total, 200);
});

await test('10000+ anúncios: a nota sobe até a metade do melhor e guarda a busca larga', async () => {
  const c = fakeClient((body) => ({ id: 'n', total: body.query.stats[0].value.min > 10 ? 300 : 20000, result: ids(100) }));
  const start = { res: { id: 'w', total: 20000, result: ids(100) }, body: weightBody(10) };
  const r = await c._adjustUpgradeWeight('Standard', start, 100, false, false);
  assert.equal(r.body.query.stats[0].value.min, 30); // (50 + 10) / 2
  assert.equal(r.broad.id, 'w');
  assert.equal(start.body.query.stats[0].value.min, 10, 'a busca original não muda');
});

await test('busca por contagem: pede um mod a menos quando vem pouca coisa', async () => {
  const c = fakeClient((body) => ({ id: 'c', total: body.query.stats[0].value.min === 3 ? 2 : 50, result: ids(50) }));
  const r = await c._adjustUpgradeCount('Standard', { res: { id: 'c', total: 2, result: ids(2) }, body: countBody(3) }, 100, true, false);
  assert.equal(r.body.query.stats[0].value.min, 2);
});

await test('completa com a busca larga sem repetir anúncios', async () => {
  const c = fakeClient(() => ({}));
  const out = await c._backfillUpgrades([listing('a'), listing('b')], { id: 'w', ids: ['a', 'c', 'd', 'e'], items: [listing('a'), listing('c')] }, 4, false);
  assert.deepEqual(
    out.map((x) => x.id),
    ['a', 'b', 'c', 'd'],
  );
});

await test('sem busca nenhuma: erro claro', async () => {
  const c = fakeClient(() => ({}));
  await assert.rejects(() => c.searchUpgradesPaginated({ league: 'Standard' }), TradeError);
});

await test('soma ponderada vira "pelo menos N dos mods mais pesados"', async () => {
  const c = fakeClient(() => ({}));
  const next = c._weightToCount(weightBody(10, 15), 12);
  assert.equal(next.query.stats[0].type, 'count');
  assert.equal(next.query.stats[0].filters.length, 12);
  assert.equal(next.query.stats[0].value.min, 3);
  assert.deepEqual(next.sort, { 'stat.explicit.s0': 'desc' });
});

await test('busca complexa: metade dos mods, nunca menos que 6', async () => {
  const c = fakeClient(() => ({}));
  const half = c._reduceStatFilters(weightBody(10, 16));
  assert.equal(half.query.stats[0].filters.length, 8);
  assert.equal(half.query.stats[0].value.min, 5);
  assert.equal(c._reduceStatFilters(weightBody(10, 6)), null);
});

await test('lê a soma do anúncio ("Sum: 12.5")', async () => {
  const c = fakeClient(() => ({}));
  assert.equal(c._entryWeight(listing('a', 12.5)), 12.5);
  assert.equal(c._entryWeight({}), 0);
});

const failingSite = (errs) => {
  const c = fakeClient((body) => {
    const err = errs.shift();
    if (err) throw err;
    return { id: 'ok', total: 50, result: ids(50), body };
  });
  return c;
};

await test('limite (429), login e rede: a busca não é repetida', async () => {
  for (const err of [new TradeError('limit', { retry: 10 }), new TradeError('login', { status: 401 }), new TradeError('net', { network: true })]) {
    const c = failingSite([err]);
    const body = { ...weightBody(10, 20), sort: { 'total.dps': 'desc' } };
    await assert.rejects(() => c._upgradeSearch('Standard', body, true, true), (e) => e === err);
    assert.equal(c.searches.length, 1);
  }
});

await test('busca recusada (400): ajusta e tenta de novo', async () => {
  const c = failingSite([new TradeError('Query is too complex', { status: 400 }), new TradeError('Query is too complex', { status: 400 })]);
  const r = await c._upgradeSearch('Standard', weightBody(10, 24), false, false);
  assert.equal(c.searches.length, 3);
  assert.equal(r.body.query.stats[0].filters.length, 6);
});

await test('"too complex ... Logging in will increase this limit" (texto real do site) não é login vencido', async () => {
  const c = fakeClient(() => ({ id: 'q', total: 0, result: [] }));
  const msg = 'Query is too complex. Please reduce the amount of filters used.\nLogging in will increase this limit.';
  assert.equal(c._isLoginError(new TradeError(msg, { status: 400 })), false);
  assert.equal(c._isComplexityError(new TradeError(msg, { status: 400 })), true);
  assert.equal(c._isLoginError(new TradeError('x', { status: 401 })), true);
});

await test('arma sem login: ordem por DPS total recusada (400) vira ordem por DPS', async () => {
  const c = failingSite([new TradeError('Unknown sort key', { status: 400 })]);
  const r = await c._upgradeSearch('Standard', { ...weightBody(), sort: { 'total.dps': 'desc' } }, true, true);
  assert.deepEqual(r.body.sort, { dps: 'desc' });
  assert.equal(c.searches.length, 2);
});

await test('ligas: sem poe.ninja a lista do trade fica guardada e falha do site não repete', async () => {
  const c = Object.create(TradeClient.prototype);
  Object.assign(c, { log: () => {}, leagueList: null, leagueGuess: null, failures: new Map(), calls: [] });
  let siteDown = false;
  c.http = async (url) => {
    c.calls.push(url);
    if (url.includes('poe.ninja')) throw new TradeError('ninja down');
    if (siteDown) throw new TradeError('site down', { status: 503 });
    return { result: [{ id: 'Standard' }, { id: 'Dawn' }] };
  };
  const a = await c.leagues();
  const b = await c.leagues();
  assert.equal(a.suggested, 'Dawn');
  assert.equal(b, a);
  assert.equal(c.calls.length, 2);
  c.leagueGuess = null;
  siteDown = true;
  await assert.rejects(() => c.leagues());
  await assert.rejects(() => c.leagues());
  assert.equal(c.calls.filter((u) => u.includes('/data/leagues')).length, 2);
});

await test('ligas: endereço antigo bloqueado usa os nomes do poe.ninja', async () => {
  const c = Object.create(TradeClient.prototype);
  Object.assign(c, { log: () => {}, leagueList: null, leagueGuess: null, failures: new Map(), calls: [] });
  c.http = async (url) => {
    if (url.includes('poe.ninja')) return { economyLeagues: [{ name: 'Dawn', indexed: true, hardcore: false }, { name: 'Standard', indexed: true }] };
    throw new TradeError('blocked', { status: 403, blocked: true });
  };
  const r = await c.leagues();
  assert.deepEqual(r.list.map((l) => l.id), ['Dawn', 'Standard']);
  assert.equal(r.suggested, 'Dawn');
});

// 23/12/2026: the site answered 200 with {"result":[]} and a 4 h cache; the app fell back to Standard with no message.
await test('ligas: lista vazia do site usa os nomes do poe.ninja e pergunta de novo depois', async () => {
  const c = Object.create(TradeClient.prototype);
  Object.assign(c, { log: () => {}, leagueList: null, leagueGuess: null, failures: new Map(), calls: [] });
  let empty = true;
  c.http = async (url, init = {}) => {
    if (url.includes('poe.ninja')) return { economyLeagues: [{ name: 'Dawn', indexed: true, hardcore: false }, { name: 'Standard' }] };
    c.calls.push(init);
    return { result: empty ? [] : [{ id: 'Dawn' }, { id: 'HC Dawn' }, { id: 'Standard' }] };
  };
  const r = await c.leagues();
  assert.equal(r.suggested, 'Dawn');
  assert.equal(await c.leagues(), r, 'guardada por alguns minutos');
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].noStore, true, 'a resposta vazia não pode vir do cache');
  empty = false;
  c.forgetFailures();
  assert.deepEqual((await c.leagues()).list.map((l) => l.id), ['Dawn', 'HC Dawn', 'Standard']);
});

await test('ligas: site vazio e poe.ninja fora viram erro, nunca Standard calado', async () => {
  const c = Object.create(TradeClient.prototype);
  Object.assign(c, { log: () => {}, leagueList: null, leagueGuess: null, failures: new Map() });
  c.http = async (url) => {
    if (url.includes('poe.ninja')) throw new TradeError('ninja down');
    return { result: [] };
  };
  await assert.rejects(() => c.leagues(), /manutenção|maintenance/);
});

await test('dados do site: lista vazia não é guardada', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-trade-'));
  try {
    const c = Object.create(TradeClient.prototype);
    Object.assign(c, { log: () => {}, cache: new Map(), loading: new Map(), failures: new Map(), dataDir: dir });
    let items = [];
    c.http = async (url) => {
      if (url.endsWith('/items')) return { result: items };
      return { result: [{ id: 'explicit', entries: [] }] };
    };
    await assert.rejects(() => c.data(), /manutenção|maintenance/);
    assert.equal(fs.existsSync(path.join(dir, 'trade-data-en.json')), false);
    items = [{ id: 'armour', entries: [] }];
    c.forgetFailures();
    assert.equal((await c.data()).items.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await test('ligas: só no endereço antigo e sem login (o site novo responde 401 até logado)', async () => {
  const c = Object.create(TradeClient.prototype);
  Object.assign(c, { log: () => {}, leagueList: null, leagueGuess: null, failures: new Map(), calls: [] });
  c.http = async (url, init = {}) => {
    c.calls.push({ url, anon: !!init.forceAnonymous });
    if (url.includes('poe.ninja')) return { economyLeagues: [] };
    return { result: [{ id: 'Standard' }, { id: 'Dawn' }] };
  };
  const r = await c.leagues();
  assert.equal(r.suggested, 'Dawn');
  const leagues = c.calls.filter((x) => x.url.includes('/data/leagues'));
  assert.deepEqual(leagues, [{ url: 'https://www.pathofexile.com/api/trade2/data/leagues', anon: true }]);
});

const LVL = { disabled: false, filters: { lvl: { max: 63 } } };
const withLevel = (body) => ({ ...body, query: { ...body.query, status: { option: 'securable' }, filters: { req_filters: LVL } } });
const assertLevel = (c) => {
  assert.ok(c.searches.length > 0);
  for (const s of c.searches) assert.deepEqual(s.body.query.filters.req_filters, LVL, 'toda busca enviada leva o nível máximo');
};

await test('nível máximo: segue em todas as buscas (sem login, contagem, menos mods, ordem e nota ajustadas)', async () => {
  const errs = [new TradeError('Query is too complex', { status: 400 }), new TradeError('Query is too complex', { status: 400 }), new TradeError('Unknown sort key', { status: 400 })];
  const c = fakeClient((body) => {
    const err = errs.shift();
    if (err) throw err;
    return { id: 'q', total: body.query.stats[0].value.min >= 3 ? 2 : 50, result: ids(50) };
  });
  const r = await c.searchUpgradesPaginated({ league: 'Standard', postBody: withLevel(weightBody(10, 30)), anonymousPostBody: withLevel(weightBody(10, 30)), fetchPages: 2 });
  assert.ok(c.searches.length >= 4);
  assert.deepEqual(r.finalQuery.query.filters.req_filters, LVL);
  assertLevel(c);
});

await test('nível máximo: segue na nota que sobe e desce', async () => {
  const c = fakeClient((body) => ({ id: 'n', total: body.query.stats[0].value.min > 10 ? 300 : 20000, result: ids(100) }));
  await c._adjustUpgradeWeight('Standard', { res: { id: 'w', total: 20000, result: ids(100) }, body: withLevel(weightBody(10)) }, 100, false, false);
  const d = fakeClient((body) => ({ id: 'n', total: body.query.stats[0].value.min >= 5 ? 5 : 200, result: ids(5) }));
  await d._adjustUpgradeWeight('Standard', { res: { id: 'a', total: 5, result: ids(5) }, body: withLevel(weightBody(10)) }, 100, false, false);
  assertLevel(c);
  assertLevel(d);
});

if (errors) {
  console.log(`\n${errors} de ${checked} testes falharam.`);
  process.exit(1);
}
console.log(`busca de upgrades: ${checked} testes OK`);
