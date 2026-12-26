// Usage: npm run test:clip-restore
// Clipboard given back after a price check, against a fake Electron clipboard and a fake Windows sequence number.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Same rules as Electron 45: everything is asynchronous, and what read() gives is a live view that write() refuses.
const board = { seq: 1, data: {}, writes: 0, files: false };
const set = (data) => {
  board.data = data;
  board.seq++;
};
class ClipboardItem {
  constructor(data, live = false) {
    this.data = data;
    this.live = live;
  }
  get types() {
    return Object.keys(this.data);
  }
  async getType(type) {
    const data = this.live ? board.data : this.data;
    return data[type] ?? '';
  }
}
const fakeClipboard = {
  readText: async () => board.data['text/plain'] ?? '',
  read: async () => [new ClipboardItem(board.data, true)],
  writeText: async (t) => set({ 'text/plain': t }),
  write: async (items) => {
    if (!Array.isArray(items) || items.some((i) => !(i instanceof ClipboardItem) || i.live)) throw new Error('needs new ClipboardItem objects');
    board.writes++;
    set({ ...items[0].data });
  },
  clear: () => {
    board.writes++;
    set({});
  },
};
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { clipboard: fakeClipboard, ClipboardItem, app: { getPath: () => { throw new Error('no app'); } } } };
const fakeKoffi = {
  load: () => ({ func: (sig) => (/GetClipboardSequenceNumber/.test(sig) ? () => board.seq : /IsClipboardFormatAvailable/.test(sig) ? (f) => f === 15 && board.files : () => 0) }),
  struct: () => ({}),
  address: () => 0n,
};
const koffiPath = require.resolve('koffi');
require.cache[koffiPath] = { id: koffiPath, filename: koffiPath, loaded: true, exports: fakeKoffi };

const shared = require('../main/src/app/shared.cjs');
const clip = require('../main/src/shortcuts/clip-restore.cjs');

const ITEM_A = 'Item Class: Rings\nRarity: Rare\nGale Loop\nRuby Ring\n';
const ITEM_B = 'Item Class: Amulets\nRarity: Rare\nDoom Charm\nJade Amulet\n';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gameCopies = (text) => set({ 'text/plain': text });
const text = () => board.data['text/plain'] ?? '';

let passed = 0;
async function test(name, fn) {
  clip.resetClipRestore();
  Object.assign(board, { data: {}, writes: 0, files: false });
  shared.config = { price: { restoreClipboard: true } };
  await fn();
  passed++;
  console.log('ok -', name);
}

await test('off by default: nothing saved, nothing written', async () => {
  shared.config = { price: {} };
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  assert.equal(await clip.afterItem(board.seq, ITEM_A), null);
  assert.equal(text(), ITEM_A);
  assert.equal(board.writes, 0);
});

await test('item read: old text and its formats come back at once', async () => {
  set({ 'text/plain': 'my note', 'text/html': '<b>my note</b>' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  const w = await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), 'my note');
  assert.equal(board.data['text/html'], '<b>my note</b>');
  assert.equal(w.seq, board.seq, 'the watcher is told the new sequence, so it never reads it as a copy');
});

await test('clipboard that held an item text counts as empty', async () => {
  set({ 'text/plain': ITEM_B });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), '');
});

await test('a copy made between the item and the restore is kept', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  const itemSeq = board.seq;
  set({ 'text/plain': 'player copy' });
  assert.equal(await clip.afterItem(itemSeq, ITEM_A), null);
  assert.equal(text(), 'player copy');
});

await test('timeout with no copy: clipboard untouched', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  assert.equal(await clip.afterNoItem(), null);
  assert.equal(text(), 'my note');
  assert.equal(board.writes, 0);
});

await test('timeout after the game copied anyway: restored', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterNoItem();
  assert.equal(text(), 'my note');
});

await test('timeout after another program copied text: kept', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  set({ 'text/plain': 'other app' });
  await clip.afterNoItem();
  assert.equal(text(), 'other app');
});

await test('two quick presses: the first save is kept and the late copy is put back too', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), 'my note');
  assert.ok(clip.lateCopyExpected());
  gameCopies(ITEM_A);
  assert.ok(await clip.takeLateCopy(ITEM_A));
  assert.equal(text(), 'my note');
  assert.ok(!clip.lateCopyExpected());
});

await test('second check after the first finished saves the restored text, not the item', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  await clip.beforeCopy();
  gameCopies(ITEM_B);
  await clip.afterItem(board.seq, ITEM_B);
  assert.equal(text(), 'my note');
});

await test('press during the late window while the late item sits there keeps the first save', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  gameCopies(ITEM_A);
  await clip.beforeCopy();
  gameCopies(ITEM_B);
  await clip.afterItem(board.seq, ITEM_B);
  assert.equal(text(), 'my note');
});

await test('late window ends: a later item copy by the player is left alone', async () => {
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  await sleep(clip.LATE_COPY_MS + 50);
  gameCopies(ITEM_B);
  assert.equal(await clip.takeLateCopy(ITEM_B), null);
  assert.equal(text(), ITEM_B);
});

await test('empty clipboard before: item text is cleared after the check', async () => {
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), '');
});

await test('files copied in Explorer: nothing restored, nothing wiped', async () => {
  board.files = true;
  await clip.beforeCopy();
  board.files = false;
  gameCopies(ITEM_A);
  assert.equal(await clip.afterItem(board.seq, ITEM_A), null);
  assert.equal(text(), ITEM_A);
  assert.equal(board.writes, 0);
});

await test('image copied before: it comes back', async () => {
  set({ 'image/png': 'PNG' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.deepEqual(board.data, { 'image/png': 'PNG' });
});

await test('text with an app format of its own: the text comes back', async () => {
  set({ 'text/plain': 'cell', 'application/x-sheet': 'raw' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.deepEqual(board.data, { 'text/plain': 'cell' });
});

await test('only a format that cannot be put back: nothing wiped', async () => {
  set({ 'application/x-sheet': 'raw' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  assert.equal(await clip.afterItem(board.seq, ITEM_A), null);
  assert.equal(text(), ITEM_A);
});

await test('the copy is sent only after the old text is saved', async () => {
  set({ 'text/plain': 'my note' });
  clip.copySaved(() => gameCopies(ITEM_A), () => true);
  assert.equal(text(), 'my note', 'not yet');
  await sleep(5);
  assert.equal(text(), ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), 'my note');
});

await test('option off: the copy is sent right away', async () => {
  shared.config = { price: {} };
  let sent = false;
  clip.copySaved(() => (sent = true), () => true);
  assert.ok(sent);
});

await test('request dropped while saving: no copy, and the save is not reused', async () => {
  set({ 'text/plain': 'old' });
  let sent = false;
  clip.copySaved(() => (sent = true), () => false);
  await sleep(5);
  assert.ok(!sent);
  set({ 'text/plain': 'newer' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), 'newer');
});

await test('two presses while saving share one save', async () => {
  set({ 'text/plain': 'my note' });
  await Promise.all([clip.beforeCopy(), clip.beforeCopy()]);
  gameCopies(ITEM_A);
  await clip.afterItem(board.seq, ITEM_A);
  assert.ok(clip.lateCopyExpected());
  assert.equal(text(), 'my note');
});

await test('first request dropped while a second waits for the same save: the second still puts it back', async () => {
  set({ 'text/plain': 'my note' });
  clip.copySaved(() => assert.fail('dropped'), () => false);
  clip.copySaved(() => gameCopies(ITEM_A), () => true);
  await sleep(5);
  await clip.afterItem(board.seq, ITEM_A);
  assert.equal(text(), 'my note');
  assert.ok(!clip.lateCopyExpected());
});

await test('press while the old text is still being written: the new save takes it, not the item', async () => {
  const write = fakeClipboard.write;
  set({ 'text/plain': 'my note' });
  await clip.beforeCopy();
  gameCopies(ITEM_A);
  fakeClipboard.write = async (items) => {
    await sleep(20);
    return write(items);
  };
  const first = clip.afterItem(board.seq, ITEM_A);
  await sleep(2);
  await clip.beforeCopy();
  await first;
  fakeClipboard.write = write;
  gameCopies(ITEM_B);
  await clip.afterItem(board.seq, ITEM_B);
  assert.equal(text(), 'my note');
});

await test('clipboard that never answers does not hold the copy', async () => {
  const read = fakeClipboard.readText;
  fakeClipboard.readText = () => new Promise(() => {});
  let sent = false;
  clip.copySaved(() => (sent = true), () => true);
  await sleep(clip.SAVE_WAIT_MS + 60);
  fakeClipboard.readText = read;
  assert.ok(sent);
});

console.log(`\n${passed} tests passed`);
