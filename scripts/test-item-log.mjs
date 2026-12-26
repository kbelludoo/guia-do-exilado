// Usage: npm run test:item-log
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-item-log-'));
// Outside Electron: a fake app that keeps the file in a temporary folder.
require.cache[require.resolve('electron')] = { exports: { app: { getPath: () => dir } } };
const shared = require('../main/src/app/shared.cjs');
const { logItem, itemLogFile } = require('../main/src/app/item-log.cjs');

// No existsSync first: the rotation can rename the file between the check and the read.
const read = () => {
  try {
    return fs.readFileSync(itemLogFile(), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw e;
  }
};
const entries = () => read().match(/=====/g)?.length ?? 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The log is written in the background and a CI disk can be slow: wait for the entries, then a little more to catch an extra one.
async function settle(expected) {
  const limit = Date.now() + 5000;
  while (entries() !== expected && Date.now() < limit) await wait(20);
  await wait(100);
}
const ITEM = 'Item Class: Boots\r\nRarity: Rare\r\nGale Stride\r\nStone Greaves\r\n--------\r\nItem Level: 80\r\n';

try {
  shared.config = { window: { debugItems: false } };
  logItem(ITEM);
  await settle(0);
  assert.equal(read(), '', 'desligado não grava');

  shared.config = { window: { debugItems: true } };
  logItem(ITEM);
  logItem(ITEM);
  await settle(1);
  assert.equal(entries(), 1, 'o mesmo item seguido grava uma vez');
  assert.ok(read().includes('Item Class: Boots\nRarity: Rare'), 'texto do item com fim de linha do Windows normalizado');
  assert.ok(/^===== \d{4}-\d{2}-\d{2}T/.test(read()), 'cada item com data e hora');

  logItem(ITEM.replace('Boots', 'Gloves'));
  logItem(ITEM);
  await settle(3);
  assert.equal(entries(), 3, 'item diferente no meio grava de novo');

  fs.appendFileSync(itemLogFile(), 'x'.repeat(5 * 1024 * 1024 + 1));
  logItem(ITEM.replace('Boots', 'Helmets'));
  await settle(1);
  assert.ok(fs.existsSync(itemLogFile() + '.old'), 'acima de 5 MB o arquivo vira .old');
  assert.equal(entries(), 1, 'arquivo novo começa só com o item novo');

  shared.config = { window: { debugItems: false } };
  logItem(ITEM);
  shared.config = { window: { debugItems: true } };
  logItem(ITEM);
  logItem(ITEM);
  await settle(2);
  assert.equal(entries(), 2, 'desligar e ligar de novo grava o mesmo item outra vez');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('debug de itens: 8 testes OK');
