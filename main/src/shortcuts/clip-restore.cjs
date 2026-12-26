'use strict';
const { clipboard } = require('electron');
const { clipboardSequence, clipboardHasFiles } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { looksLikeItem } = require('../app/item-text.cjs');
const { readContents, writeContents, isEmpty } = require('./clip-content.cjs');

// A second copy sent before the first arrived may land just after the restore; it is put back too within this time.
const LATE_COPY_MS = 800;
// A save never closed (window crashed mid-wait) is not reused past this.
const STALE_MS = 15000;
// Reading the clipboard takes about 1 ms; one that does not answer must not hold the player's copy.
const SAVE_WAIT_MS = 250;

let session = null;
let saving = null;
// Copies asked for while the same save runs.
let asked = 0;
// The old text on its way back: a new save waits for it, or would take the item for the player's text.
let restoring = null;

function restoreEnabled() {
  return shared.config?.price?.restoreClipboard === true;
}

const readText = async () => (await clipboard.readText()) || '';

// Item text already there counts as nothing, so a second check never puts back the first item.
// Files copied in Explorer cannot be put back, so the restore is skipped for them.
async function snapshot() {
  await restoring;
  const text = await readText();
  if (looksLikeItem(text)) return { text: '', contents: {}, wasItem: true };
  if (clipboardHasFiles()) return null;
  const { contents, skipped } = await readContents();
  return skipped && isEmpty(contents) ? null : { text, contents, wasItem: false };
}

async function snapshotInTime() {
  let timer = null;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), SAVE_WAIT_MS);
  });
  try {
    return await Promise.race([snapshot(), late]);
  } catch (err) {
    dlog('clipboard not saved', { msg: String(err?.message || err) });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function writeSaved(saved) {
  const writing = putBack(saved).finally(() => {
    if (restoring === writing) restoring = null;
  });
  restoring = writing;
  return writing;
}

async function putBack(saved) {
  try {
    await writeContents(saved.contents);
  } catch (err) {
    dlog('clipboard not restored', { msg: String(err?.message || err) });
    return null;
  }
  return { seq: clipboardSequence(), text: saved.text };
}

function inLateWindow(now = Date.now()) {
  return !!session && session.done && now < session.lateUntil;
}

async function save() {
  const now = Date.now();
  const snap = await snapshotInTime();
  if (!snap) {
    session = null;
    return;
  }
  const saved = snap.wasItem && inLateWindow() ? session.saved : { text: snap.text, contents: snap.contents };
  session = { saved, at: now, startSeq: clipboardSequence(), expected: asked, done: false, lateUntil: 0 };
}

const oneMoreCopy = () => {
  if (session && !session.done) session = { ...session, expected: session.expected + 1 };
};

// Right before the game is asked to copy; a press while a copy is still awaited keeps the first save. Null = nothing to wait for.
function beforeCopy() {
  if (!restoreEnabled()) return null;
  if (saving) {
    asked++;
    return saving;
  }
  if (session && !session.done && Date.now() - session.at < STALE_MS) {
    oneMoreCopy();
    return null;
  }
  asked = 1;
  saving = save().finally(() => {
    saving = null;
  });
  return saving;
}

// Sends the copy once the old clipboard is saved; a request dropped meanwhile leaves no save behind.
function copySaved(send, stillWanted) {
  const ready = beforeCopy();
  if (!ready) return void send();
  void ready.then(() => {
    if (stillWanted()) send();
    else if (session && !session.done) session = session.expected > 1 ? { ...session, expected: session.expected - 1 } : null;
  });
}

// The saved clipboard may hold private text: kept only while a late copy can still come back.
function close(restore) {
  const s = session;
  const expected = Math.max(0, s.expected - 1);
  const lateUntil = expected > 0 ? Date.now() + LATE_COPY_MS : 0;
  session = lateUntil ? { ...s, expected, done: true, lateUntil } : null;
  if (lateUntil) {
    const t = setTimeout(() => {
      if (session && session.done && session.lateUntil === lateUntil) session = null;
    }, LATE_COPY_MS + 50);
    t.unref?.();
  }
  return restore ? writeSaved(s.saved) : null;
}

async function stillHolds(seq, text) {
  const now = clipboardSequence();
  if (seq !== null && now !== null) return now === seq;
  return (await readText()) === text;
}

// The item text was read for the price or compare window: put the old clipboard back now, unless something was copied since.
async function afterItem(seq, text) {
  if (!session || session.done) return null;
  const holds = await stillHolds(seq, text);
  return session && !session.done ? close(holds) : null;
}

// No item came in time (or the copy was not used): restore only if the game left item text or emptied the clipboard.
async function afterNoItem() {
  if (!session || session.done) return null;
  const seq = clipboardSequence();
  if (seq !== null && seq === session.startSeq) return close(false);
  const now = await readText();
  return session && !session.done ? close(now === '' || looksLikeItem(now)) : null;
}

function lateCopyExpected() {
  return inLateWindow() && session.expected > 0;
}

// A later copy of an earlier press arrived after the restore: it is put back again and not shown.
function takeLateCopy(text) {
  if (!lateCopyExpected() || !looksLikeItem(text)) return null;
  session = { ...session, expected: session.expected - 1 };
  dlog('clipboard: late item copy put back');
  return writeSaved(session.saved);
}

function resetClipRestore() {
  session = null;
  saving = null;
  restoring = null;
}

Object.assign(exports, { beforeCopy, copySaved, afterItem, afterNoItem, lateCopyExpected, takeLateCopy, restoreEnabled, resetClipRestore, LATE_COPY_MS, SAVE_WAIT_MS });
