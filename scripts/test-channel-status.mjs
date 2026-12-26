// Usage: npm run test:channel
// Live badge (main/src/app/channel.cjs): reads only the status file of the guia-do-exilado-status repository.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const file = path.resolve(import.meta.dirname, '..', 'main', 'src', 'app', 'channel.cjs');

const fake = { reply: null, urls: [] };
const originalLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === 'electron' && parent?.filename === file) {
    return {
      net: {
        fetch: async (url) => {
          fake.urls.push(url);
          const r = typeof fake.reply === 'function' ? fake.reply() : fake.reply;
          if (r instanceof Error) throw r;
          return { ok: r.status === 200, status: r.status, text: async () => r.body };
        },
      },
    };
  }
  return originalLoad.call(this, request, parent, ...rest);
};
const { ChannelWatcher } = require(file);
Module._load = originalLoad;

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

const OFF = { live: false, title: '', game: '', viewers: 0 };
const status = (obj) => ({ status: 200, body: JSON.stringify(obj) });
async function check(reply) {
  fake.reply = reply;
  fake.urls = [];
  const emitted = [];
  const w = new ChannelWatcher((s) => emitted.push(s), () => {}, () => true);
  const got = await w.check();
  return { got, emitted };
}

await test('lê só o arquivo do repositório guia-do-exilado-status', async () => {
  await check(status({ live: false, updated: new Date().toISOString() }));
  assert.deepEqual(fake.urls, ['https://raw.githubusercontent.com/zahduk/guia-do-exilado-status/main/twitch.json']);
  const src = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(src, /workers\.dev/, 'nenhum Worker consultado de tempos em tempos');
});

await test('ao vivo com arquivo recente', async () => {
  const { got, emitted } = await check(status({ live: true, title: 'Campanha', game: 'Path of Exile 2', viewers: 42, updated: new Date().toISOString() }));
  assert.deepEqual(got, { live: true, title: 'Campanha', game: 'Path of Exile 2', viewers: 42 });
  assert.equal(emitted.length, 1);
});

await test('arquivo velho (robô parado) não mostra ao vivo', async () => {
  const old = new Date(Date.now() - 41 * 60 * 1000).toISOString();
  assert.equal((await check(status({ live: true, title: 'x', updated: old }))).got.live, false);
  assert.equal((await check(status({ live: true, title: 'x' }))).got.live, false, 'sem data');
});

await test('arquivo ruim, 404 ou sem internet ficam offline', async () => {
  for (const r of [{ status: 404, body: '' }, { status: 200, body: '<html>' }, status({ title: 'sem live' }), status({ live: 'true', updated: new Date().toISOString() }), new Error('offline')]) {
    assert.deepEqual((await check(r)).got, OFF);
  }
});

await test('título limpo, cortado e espectadores no limite', async () => {
  const { got } = await check(status({ live: true, title: 'a\nb\u0000c' + 'x'.repeat(300), game: 7, viewers: -5, updated: new Date().toISOString() }));
  assert.equal(got.title.length, 140);
  assert.match(got.title, /^a b c/);
  assert.equal(got.game, '');
  assert.equal(got.viewers, 0);
});

await test('mesmo estado não avisa a tela de novo', async () => {
  fake.reply = status({ live: false, updated: new Date().toISOString() });
  const emitted = [];
  const w = new ChannelWatcher((s) => emitted.push(s), () => {}, () => true);
  await w.check();
  await w.check();
  assert.equal(emitted.length, 1);
});

await test('selo desligado nas Configurações: nada é baixado', async () => {
  fake.urls = [];
  const w = new ChannelWatcher(() => {}, () => {}, () => false);
  await w.check();
  assert.equal(fake.urls.length, 0);
});

if (failed) process.exit(1);
