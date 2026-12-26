'use strict';
const { foregroundInfo, sendChatPaste, clipboardSequence } = require('../app/win32.cjs');
const { clipboard } = require('electron');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const clipboardWatch = require('./clipboard-watch.cjs');
const { readContents, writeContents, isEmpty } = require('./clip-content.cjs');

// Long enough for a game hitch: a Ctrl+V queued after the restore would paste (and send) the player's old clipboard.
const RESTORE_MS = 1500;

let clipRestore = null;

function cancelClipRestore() {
  if (clipRestore) clearTimeout(clipRestore.timer);
  clipRestore = null;
}

// A format Electron cannot read is simply not kept and never blocks the message.
async function saveClipboard() {
  try {
    return (await readContents()).contents;
  } catch (err) {
    dlog('chat: clipboard not saved', { msg: err.message });
    return {};
  }
}

// Noted as our own: an old item put back here is not the one a price check is waiting for.
async function restoreClipboard(saved) {
  const writing = writeContents(saved).then(async () => ({ seq: clipboardSequence(), text: (await saved['text/plain']?.text?.()) ?? '' }));
  try {
    await clipboardWatch.noteOwnWrite(writing);
  } catch (err) {
    dlog('chat: clipboard not restored', { msg: err.message });
  }
}

let sending = Promise.resolve();

function sendChatCommand(command, heldAccelerator = '') {
  const next = sending.then(() => sendOne(command, heldAccelerator));
  sending = next.catch(() => {});
  return next;
}

async function sendOne(command, heldAccelerator) {
  // One key = one message: only the first line counts (a line break in the text would send more than one message).
  const text = String(command || '').split(/\r?\n/)[0].trim().slice(0, 256);
  if (!text || !foregroundInfo().poeFocused) return false;
  shared.suppressClipUntil = Date.now() + RESTORE_MS + 1000;
  // A second message right after another: the clipboard still holds the first one, so keep what was saved before it.
  const saved = clipRestore ? clipRestore.saved : await saveClipboard();
  cancelClipRestore();
  await clipboard.writeText(text);
  const ourSeq = clipboardSequence();
  // The clipboard calls above can take a moment: if the game lost focus meanwhile, nothing is typed elsewhere.
  if (!foregroundInfo().poeFocused) {
    await restoreClipboard(saved);
    return false;
  }
  if (!(await sendChatPaste(heldAccelerator, () => foregroundInfo().poeFocused))) {
    dlog('chat macro cancelada (jogo sem foco)');
    await restoreClipboard(saved);
    return false;
  }
  dlog('chat macro', { command: text.startsWith('@') ? 'whisper' : text.split(' ')[0] });
  const timer = setTimeout(async () => {
    clipRestore = null;
    if (isEmpty(saved)) return;
    const changed = ourSeq !== null ? clipboardSequence() !== ourSeq : (await clipboardWatch.readClipboardText()) !== text;
    if (!changed) await restoreClipboard(saved);
  }, RESTORE_MS);
  clipRestore = { saved, timer };
  return true;
}

Object.assign(exports, { sendChatCommand, cancelClipRestore });
