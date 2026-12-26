// Cloudflare Worker of the live badge and the hourly economy (cloudflare/twitch-status/worker.js), with a fake network.
// Usage: node --no-warnings scripts/test-twitch-worker.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../cloudflare/twitch-status/worker.js', import.meta.url), 'utf8');
const env = { TWITCH_CLIENT_ID: 'id', TWITCH_CLIENT_SECRET: 'secret', GITHUB_TOKEN: 'gh' };
const at = (hhmm) => ({ scheduledTime: Date.parse(`2026-12-22T${hhmm}:00Z`) });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const realFetch = globalThis.fetch;
const realError = console.error;
let copy = 0;

// Runs one cron tick on a fresh copy of the Worker (it keeps the Twitch token in memory). fail = { 'part of the url': status }.
async function tick(event, { vars = env, fail = {} } = {}) {
  const worker = (await import(`data:text/javascript,${encodeURIComponent(`${source}\n// ${copy++}`)}`)).default;
  const calls = [];
  const logs = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', auth: init.headers?.Authorization, body: init.body });
    const broken = Object.keys(fail).find((part) => String(url).includes(part));
    if (broken) return json({ message: 'no' }, fail[broken]);
    if (url.includes('id.twitch.tv')) return json({ access_token: 'tw', expires_in: 3600 });
    if (url.includes('api.twitch.tv')) return json({ data: [{ type: 'live', title: 'x', game_name: 'PoE 2', viewer_count: 3 }] });
    if (url.includes('/dispatches')) return new Response(null, { status: 204 });
    return json({ sha: 'abc' });
  };
  console.error = (line) => logs.push(line);
  let error = null;
  try {
    await worker.scheduled(event, vars);
  } catch (err) {
    error = err;
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
  }
  return { error, logs, dispatches: calls.filter((c) => c.url.includes('/dispatches')), published: calls.some((c) => c.method === 'PATCH') };
}

let count = 0;
async function test(name, fn) {
  try {
    await fn();
    count++;
  } catch (err) {
    process.exitCode = 1;
    console.error(`ERRO: ${name}\n  ${err.message}`);
  }
}

await test('minuto 15: grava o selo e chama a Action da economia uma vez', async () => {
  const r = await tick(at('07:15'));
  assert.equal(r.error, null);
  assert.equal(r.published, true);
  assert.equal(r.dispatches.length, 1);
  const [d] = r.dispatches;
  assert.equal(d.url, 'https://api.github.com/repos/zahduk/guia-do-exilado-status/actions/workflows/economy.yml/dispatches');
  assert.deepEqual([d.method, d.auth, JSON.parse(d.body)], ['POST', 'Bearer gh', { ref: 'actions' }]);
});

await test('24 horas de cron: 96 rodadas, 24 chamadas da economia', async () => {
  let n = 0;
  for (let i = 0; i < 96; i++) n += (await tick({ scheduledTime: Date.parse('2026-12-22T00:00:00Z') + i * 15 * 60_000 })).dispatches.length;
  assert.equal(n, 24);
});

await test('minutos 0, 30 e 45: só o selo', async () => {
  for (const t of ['07:00', '07:30', '07:45']) {
    const r = await tick(at(t));
    assert.deepEqual([r.error, r.published, r.dispatches.length], [null, true, 0], t);
  }
});

await test('Twitch fora do ar: a economia roda mesmo assim e o erro aparece', async () => {
  const r = await tick(at('07:15'), { fail: { 'api.twitch.tv': 503 } });
  assert.equal(r.dispatches.length, 1);
  assert.match(r.error.message, /streams HTTP 503/);
  assert.equal(r.published, false);
});

await test('chave sem permissão de Actions: o selo é gravado e o log diz o motivo', async () => {
  const r = await tick(at('07:15'), { fail: { '/dispatches': 403 } });
  assert.equal(r.published, true);
  assert.deepEqual(r.logs, ['economy: could not start the Action (403)']);
  assert.equal(r.error.status, 403);
});

await test('GitHub negando a gravação: a economia ainda é chamada', async () => {
  const r = await tick(at('07:15'), { fail: { '/git/trees': 401 } });
  assert.equal(r.dispatches.length, 1);
  assert.deepEqual(r.logs, ['twitch status: GitHub write failed (401)']);
});

await test('sem os segredos: sem a chave do GitHub nada é chamado; sem a Twitch, só a economia', async () => {
  const none = await tick(at('07:15'), { vars: {} });
  assert.deepEqual([none.dispatches.length, none.published, !!none.error], [0, false, true]);
  const noTwitch = await tick(at('07:15'), { vars: { GITHUB_TOKEN: 'gh' } });
  assert.deepEqual([noTwitch.dispatches.length, noTwitch.published, !!noTwitch.error], [1, false, true]);
});

await test('o segredo nunca aparece no log nem no erro', async () => {
  const r = await tick(at('07:15'), { vars: { ...env, GITHUB_TOKEN: 'TOKEN-SECRETO' }, fail: { 'api.github.com': 403 } });
  assert.ok(!JSON.stringify([r.logs, r.error?.message]).includes('TOKEN-SECRETO'));
});

if (!process.exitCode) console.log(`Worker da live e da economia: ${count} testes OK`);
