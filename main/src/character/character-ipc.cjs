'use strict';
// Meu personagem: a PoB2 code, PoB2 paste link or PoB2 file of the player's real character, saved as pob-builds/character.xml.
// main never writes config.character: the renderer keeps the profile and the config entry.
const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, ipcMain } = require('electron');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { tr } = require('../app/lang.cjs');
const { parseBuildMeta, isPobXml } = require('../pob/pob-build-data.cjs');
const { classifyInput } = require('../follow/import-input.cjs');
const { pobXmlFromText, xmlFromPaste } = require('../follow/import-paste.cjs');
const { FollowError } = require('../follow/follow-errors.cjs');
const { CHARACTER_FILE, characterProfile } = require('./character-profile.cjs');
const { activeStageFromPobXml } = require('../follow/pob-follow.cjs');

// Same cap as the follow PoB files, so the file is never refused when read back.
const MAX_POB_BYTES = 16 * 1024 * 1024;
const FETCH_CODES = new Set(['network', 'blocked', 'not-found']);

let importing = false;

function defaultDeps() {
  const net = require('../follow/import-net.cjs');
  const page = require('../follow/page-window.cjs');
  return { fetchText: net.fetchText, pageFetch: page.pageFetch, dir: path.join(app.getPath('userData'), 'pob-builds') };
}

function fromMain(e) {
  return Boolean(
    shared.mainWin &&
      !shared.mainWin.isDestroyed() &&
      e.sender === shared.mainWin.webContents &&
      e.senderFrame === shared.mainWin.webContents.mainFrame,
  );
}

const refuse = (code) => ({ ok: false, code });

// Only a real character: PoB2 codes and paste links. Site planners and guides are someone else's build.
async function xmlFor(input, deps) {
  const target = classifyInput(input);
  if (target.error === 'empty') return refuse('empty');
  if (target.error === 'invalid') return refuse('invalid');
  if (target.error) return refuse('not-pob');
  if (target.kind === 'pob-code') {
    try {
      return { ok: true, xml: pobXmlFromText(target.code) };
    } catch {
      return refuse('invalid');
    }
  }
  if (target.kind !== 'paste') return refuse('not-pob');
  try {
    return { ok: true, xml: await xmlFromPaste(target, deps) };
  } catch (err) {
    const code = err instanceof FollowError ? err.code : '';
    return refuse(code && !FETCH_CODES.has(code) ? 'invalid' : 'fetch');
  }
}

// Written beside and renamed: a failed write never leaves half a file for the comparator.
function writeAtomic(dir, xml) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, CHARACTER_FILE);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, xml, 'utf8');
  try {
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return target;
}

async function importCharacter(input, deps = defaultDeps()) {
  const got = await xmlFor(String(input ?? ''), deps);
  return got.ok ? saveCharacter(got.xml, deps.dir) : got;
}

// The file is copied: moving or deleting the player's own file later changes nothing here.
async function importCharacterFile(file, dir = defaultDeps().dir) {
  try {
    const st = await fs.promises.stat(file);
    if (!st.isFile() || st.size > MAX_POB_BYTES) return refuse('file');
    const xml = await fs.promises.readFile(file, 'utf8');
    return isPobXml(xml) ? saveCharacter(xml, dir) : refuse('file');
  } catch (err) {
    dlog('meu personagem: arquivo não lido', { code: err?.code || 'erro' });
    return refuse('file');
  }
}

async function pickCharacterFile() {
  const res = await dialog.showOpenDialog(shared.mainWin, {
    title: tr('Abra o arquivo do seu personagem', 'Open your character file'),
    filters: [{ name: 'Path of Building 2 (XML)', extensions: ['xml'] }],
    properties: ['openFile'],
  });
  return res.canceled || !res.filePaths[0] ? refuse('cancelled') : importCharacterFile(res.filePaths[0]);
}

function saveCharacter(xml, dir) {
  if (!isPobXml(xml) || Buffer.byteLength(xml, 'utf8') > MAX_POB_BYTES) return refuse('invalid');
  const m = parseBuildMeta(xml);
  const meta = { level: m.level > 0 ? m.level : null, className: m.className, ascendancy: m.ascendClassName };
  try {
    return { ok: true, xmlPath: writeAtomic(dir, xml), meta };
  } catch (err) {
    dlog('meu personagem: arquivo não gravado', { code: err?.code || 'erro' });
    return refuse('invalid');
  }
}

async function guarded(run) {
  if (importing) return refuse('fetch');
  importing = true;
  try {
    const res = await run();
    // Only the outcome goes to the log: links can carry account names.
    dlog('meu personagem: importação', res.ok ? { ok: true } : { code: res.code });
    return res;
  } catch {
    return refuse('invalid');
  } finally {
    importing = false;
  }
}

// The pasted character as one stage (items, gems, tree) for the My character page; null when its file is gone or unreadable.
async function characterStage(itemSetId = '', treeSetId = '', config = shared.config) {
  const profile = characterProfile(config);
  if (!profile) return null;
  try {
    const st = await fs.promises.stat(profile.xmlPath);
    if (st.size > MAX_POB_BYTES) return null;
    const xml = await fs.promises.readFile(profile.xmlPath, 'utf8');
    return isPobXml(xml) ? activeStageFromPobXml(xml, String(itemSetId || ''), String(treeSetId || '')) : null;
  } catch (err) {
    dlog('meu personagem: leitura falhou', { code: err?.code || 'erro' });
    return null;
  }
}

function registerCharacterIpc() {
  ipcMain.handle('character:import', (e, input) => (fromMain(e) ? guarded(() => importCharacter(input)) : refuse('invalid')));
  ipcMain.handle('character:open-file', (e) => (fromMain(e) ? guarded(pickCharacterFile) : refuse('invalid')));
  ipcMain.handle('character:stage', (e, itemSetId, treeSetId) => (fromMain(e) ? characterStage(itemSetId, treeSetId) : null));
}

Object.assign(exports, { registerCharacterIpc, importCharacter, importCharacterFile, characterStage });
