// Usage: npm run test:pob-discovery
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const discovery = require('../main/src/pob/pob-discovery.cjs');

let checked = 0;
let errors = 0;
const test = async (name, fn) => {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.message}`);
  }
};

// Counts both searches; pob2-data reads them from the module object, so the stubs are seen.
const realAsync = discovery.detectCommonPobInstallationAsync;
let syncCalls = 0;
let asyncCalls = 0;
discovery.detectCommonPobInstallation = () => {
  syncCalls++;
  throw new Error('sync discovery called on the hot path');
};
discovery.detectCommonPobInstallationAsync = async (saved) => {
  asyncCalls++;
  return realAsync(saved);
};
const pob2 = require('../main/src/pob/pob2-data.cjs');
pob2.setBackgroundDiscovery(true);

await test('without prepare the read answers at once and only starts the async search', async () => {
  const res = pob2.treeJson('', '');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'POB2_MISSING');
  assert.equal(syncCalls, 0);
  assert.equal(asyncCalls, 1);
});

await test('calls in a row share one async search', async () => {
  await Promise.all([pob2.preparePobFolder(''), pob2.preparePobFolder(''), pob2.preparePobFolder('')]);
  assert.equal(asyncCalls, 1);
  assert.equal(syncCalls, 0);
});

await test('a saved folder skips the search', async () => {
  await pob2.preparePobFolder('Z:/pasta-que-nao-existe');
  assert.equal(asyncCalls, 1);
});

await test('the event loop keeps running while the async search runs', async () => {
  let ticks = 0;
  const iv = setInterval(() => ticks++, 5);
  const t0 = Date.now();
  await realAsync('');
  clearInterval(iv);
  if (process.platform === 'win32' && Date.now() - t0 > 100) assert.ok(ticks > 0, 'no timer ran during the search');
});

const found = await realAsync('');
await test('after prepare the read uses the found folder without the sync search', async () => {
  const res = pob2.treeJson('', '');
  if (found) {
    assert.equal(res.ok, true, res.error);
    assert.ok(res.data.versions.length > 0);
  } else {
    assert.equal(res.code, 'POB2_MISSING');
  }
  assert.equal(syncCalls, 0);
});

await test('the async search finds the same folder as the sync one', async () => {
  const sync = discovery.discoverPobInstallations('');
  assert.equal(found, sync.selected ? sync.selected.path : '');
});

if (!found) console.log('aviso: Path of Building 2 não encontrado neste PC; leitura real não testada');
console.log(`${checked - errors}/${checked} ok`);
if (errors) process.exit(1);
