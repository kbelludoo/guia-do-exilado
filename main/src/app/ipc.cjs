'use strict';
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { app, ipcMain, clipboard, shell } = require('electron');
const fs = require('node:fs');
const shared = require('./shared.cjs');
const { dlog } = require('./debug-log.cjs');
const { sanitizeConfig, openExternalHttps } = require('./security.cjs');
const { tr } = require('./lang.cjs');
const { itemLogFile } = require('./item-log.cjs');
const { revealDebugLog } = require('./support-log.cjs');
const { hudSize, appZoom } = require('../windowing/zoom.cjs');
const logSession = require('../host-files/log-session.cjs');
const obsMirror = require('../server/obs-mirror.cjs');
const clipboardWatch = require('../shortcuts/clipboard-watch.cjs');
const gameFocus = require('../shortcuts/game-focus.cjs');
const hotkeys = require('../shortcuts/hotkeys.cjs');
const hudWindow = require('../windowing/hud-window.cjs');
const overlays = require('../windowing/overlays.cjs');
const mainWindow = require('../windowing/main-window.cjs');
const trayMenu = require('../windowing/tray.cjs');
const { refitOverlays } = require('../windowing/refit.cjs');

// --- slot: castles ---
const castlesIpc = require('../castles/castles-ipc.cjs');

// --- slot: treq ---
const tradeRequestsIpc = require('../trade/trade-requests-ipc.cjs');

// --- slot: whiteboard ---
const { keepToolbarFields } = require('../whiteboard/whiteboard-data.cjs');

// The page waits for its first save: a part that fails must not refuse it and leave the window blank.
function guarded(part, run) {
  try {
    run();
  } catch (err) {
    dlog('configuração: parte falhou', { parte: part, erro: String(err?.message || err).slice(0, 200) });
  }
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function exportsDir() {
  return path.join(app.getPath('documents'), 'Guia do Exilado');
}

// Sections this window did not change keep what another window saved meanwhile.
function keepOthersChanges(raw, base, current) {
  if (!isObj(raw) || !isObj(base) || !isObj(current)) return raw;
  const kept = Object.entries(current).filter(([k, v]) => isDeepStrictEqual(raw[k], base[k]) && !isDeepStrictEqual(raw[k], v));
  return kept.length ? { ...raw, ...Object.fromEntries(kept) } : raw;
}

function registerAppIpc() {
  ipcMain.handle('config:get', () => shared.config);
  ipcMain.handle('config:set', (e, raw, base) => {
    const prev = shared.config;
    const merged = keepOthersChanges(raw, base, prev);
    // Fields the main process acts on (log file, OBS key, PoB folder) are checked before saving.
    const next = sanitizeConfig(merged, prev);
    if (!next) return false;
    // The HUD position is saved by the main process on drag end; the UI's copy must not restore the old one.
    if (prev?.hud?.pos && next.hud && typeof next.hud === 'object') {
      next.hud = { ...next.hud, pos: prev.hud.pos, posH: prev.hud.posH, posW: prev.hud.posW, posV: prev.hud.posV };
    }
    if (next.layouts && typeof next.layouts === 'object') next.layouts = { ...next.layouts, pos: prev?.layouts?.pos ?? null, pinned: prev?.layouts?.pinned === true };
    // --- slot: gems ---
    if (next.gems && typeof next.gems === 'object') next.gems = { ...next.gems, pos: prev?.gems?.pos ?? null, pinned: prev?.gems?.pinned === true };

    // --- slot: tree ---
    if (next.tree && typeof next.tree === 'object') next.tree = { ...next.tree, pos: prev?.tree?.pos ?? null, scale: prev?.tree?.scale ?? 1, pinned: prev?.tree?.pinned === true };

    // --- slot: stash ---

    // --- slot: runes ---
    if (next.runes && typeof next.runes === 'object') next.runes = { ...next.runes, pos: prev?.runes?.pos ?? null, pinned: prev?.runes?.pinned === true };

    // --- slot: follow ---
    if (next.follow && typeof next.follow === 'object') next.follow = { ...next.follow, activeId: prev?.follow?.activeId ?? '', pos: prev?.follow?.pos ?? null, pinned: prev?.follow?.pinned === true };

    // --- slot: live ---
    if (next.live && typeof next.live === 'object') next.live = { ...next.live, pos: prev?.live?.pos ?? null, pinned: prev?.live?.pinned === true };

    // --- slot: castles ---
    if (next.castles && typeof next.castles === 'object') next.castles = { ...next.castles, pos: prev?.castles?.pos ?? null, pinned: prev?.castles?.pinned === true };

    // --- slot: treq ---
    if (next.tradeRequests && typeof next.tradeRequests === 'object') next.tradeRequests = { ...next.tradeRequests, pos: prev?.tradeRequests?.pos ?? null, pinned: prev?.tradeRequests?.pinned === true };

    // --- slot: whiteboard ---
    if (next.whiteboard && typeof next.whiteboard === 'object') next.whiteboard = keepToolbarFields(next.whiteboard, prev?.whiteboard);

    const oldHud = hudSize();
    shared.config = next;
    shared.configStore.write(shared.config);
    if (prev?.ui?.lang !== shared.config?.ui?.lang) trayMenu.applyLang();
    if (prev?.log?.file !== shared.config?.log?.file || prev?.log?.character !== shared.config?.log?.character) void logSession.startWatcher();
    const switched = ['price', 'pob', 'layouts', 'gems', 'tree', 'stash', 'runes', 'follow', 'whiteboard', 'rewardsScan'].some((k) => prev?.[k]?.enabled !== shared.config?.[k]?.enabled);
    if (switched || JSON.stringify(prev?.hotkeys) !== JSON.stringify(shared.config?.hotkeys) || prev?.itemInfo?.omnikey !== shared.config?.itemInfo?.omnikey) guarded('atalhos', () => hotkeys.registerHotkeys());
    guarded('área de transferência', () => clipboardWatch.startClipboardWatch());
    const layoutChanged = (prev?.hud?.layout || 'panel') !== (shared.config?.hud?.layout || 'panel');
    if (layoutChanged || prev?.hud?.scale !== shared.config?.hud?.scale || JSON.stringify(prev?.hud?.sizes) !== JSON.stringify(shared.config?.hud?.sizes)) {
      refitOverlays();
      const size = hudSize();
      if (shared.hudWin && (layoutChanged || size.width !== oldHud.width || size.height !== oldHud.height)) {
        const b = shared.hudWin.getBounds();
        // Keep the HUD centered on a layout change and inside the screen. The size asked before, since scaled screens give 1 px more.
        const x = hudWindow.clampHudX(layoutChanged ? b.x + Math.round((oldHud.width - size.width) / 2) : b.x, size.width, b);
        shared.hudWin.setBounds({ x, y: b.y + oldHud.height - size.height, ...size });
        hudWindow.saveHudPosition();
      }
    }
    obsMirror.syncObsServer(prev);
    // --- slot: castles ---
    castlesIpc.castlesConfigChanged(prev);
    // --- slot: treq ---
    if (prev?.tradeRequests?.card !== shared.config?.tradeRequests?.card) tradeRequestsIpc.tradeRequestsConfigChanged();
    if (prev?.ui?.appScale !== shared.config?.ui?.appScale && shared.mainWin && !shared.mainWin.isDestroyed()) {
      shared.mainWin.webContents.setZoomFactor(appZoom());
      mainWindow.syncTitleBar();
    }
    hudWindow.applyHudLock();
    shared.lastEnvKey = '';
    gameFocus.pollEnv();
    overlays.broadcastConfig(merged === raw ? e.sender : undefined);
    return true;
  });
  ipcMain.handle('state:get', () => shared.stateStore.read());
  ipcMain.handle('state:set', (_e, data) => {
    // Same cap as config:set, so a page bug cannot grow state.json without limit.
    if (!data || typeof data !== 'object' || JSON.stringify(data).length > 2 * 1024 * 1024) return false;
    // The page's last save comes while the app closes: nothing may be left for later then.
    return shared.quitting ? shared.stateStore.write(data) : shared.stateStore.save(data);
  });
  ipcMain.on('env:key-capture', (e, on) => {
    if (e.sender === shared.mainWin?.webContents) shared.keyCapture = on === true;
  });
  ipcMain.handle('clipboard:write', async (_e, text) => {
    await clipboard.writeText(String(text ?? ''));
    return true;
  });
  ipcMain.handle('export:save', (_e, { fileName, content }) => {
    const dir = exportsDir();
    fs.mkdirSync(dir, { recursive: true });
    let safe = String(fileName || 'campanhas-poe2.csv').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '');
    if (!/\.(csv|json)$/i.test(safe) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe)) safe = 'campanhas-poe2.csv';
    const file = path.join(dir, safe);
    if (path.dirname(file) !== dir) throw new Error(tr('Nome de arquivo inválido', 'Invalid file name'));
    // BOM only for CSV, so Excel opens it as UTF-8; JSON readers reject it.
    const bom = /\.csv$/i.test(safe) ? '\ufeff' : '';
    fs.writeFileSync(file, bom + String(content ?? ''), 'utf8');
    return file;
  });
  // Never over a running game: only once it was closed.
  ipcMain.on('sessions:reveal', () => {
    if (shared.gameMissing && shared.config?.sessions?.summary !== false) mainWindow.showMain();
  });
  ipcMain.handle('shell:openExports', () => {
    fs.mkdirSync(exportsDir(), { recursive: true });
    return shell.openPath(exportsDir());
  });
  ipcMain.handle('shell:openItemLog', () => {
    const file = itemLogFile();
    if (fs.existsSync(file)) shell.showItemInFolder(file);
    else void shell.openPath(path.dirname(file));
    return true;
  });
  ipcMain.handle('shell:openDebugLog', () => revealDebugLog(shared, logSession.hasLogFile()));
  ipcMain.handle('shell:openExternal', (_e, url) => {
    openExternalHttps(url);
    return true;
  });
  ipcMain.handle('channel:get', () => shared.channel?.status ?? null);
  ipcMain.handle('channel:refresh', () => shared.channel?.check());
  ipcMain.handle('update:get', () => shared.updater?.status ?? null);
  ipcMain.handle('update:check', () => shared.updater?.check());
  ipcMain.handle('update:install', () => shared.updater?.install());
}

Object.assign(exports, { registerAppIpc });
