'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { shell } = require('electron');
const { dlog, debugLogFile } = require('./debug-log.cjs');

// No names, paths or accounts: the player sends this file in a public channel.
function supportInfo(shared, logFound) {
  const ui = shared.config?.ui ?? {};
  return {
    version: shared.updater?.current ?? '?',
    kind: shared.updater?.kind ?? '?',
    lang: ui.lang ?? '?',
    gameNames: ui.gameNames ?? '?',
    game: shared.gameElevated ? 'administrator' : shared.gameMissing ? 'not found' : 'ok',
    log: logFound,
    refused: [...(shared.hotkeyConflicts ?? [])],
  };
}

// True when the folder opened with the file selected.
function revealDebugLog(shared, logFound) {
  dlog('suporte', supportInfo(shared, logFound));
  const file = debugLogFile();
  const exists = fs.existsSync(file);
  if (exists) shell.showItemInFolder(file);
  else void shell.openPath(path.dirname(file));
  return exists;
}

Object.assign(exports, { supportInfo, revealDebugLog });
