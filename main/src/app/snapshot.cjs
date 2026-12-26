'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const shared = require('./shared.cjs');
const { menuWidth, applyZoom } = require('../windowing/zoom.cjs');
const itemWindow = require('../windowing/item-window.cjs');
const macroMenu = require('../windowing/macro-menu.cjs');
const overlays = require('../windowing/overlays.cjs');
const priceWindow = require('../windowing/price-window.cjs');
const regexMenu = require('../windowing/regex-menu.cjs');

// Development only: captures both windows as PNG and quits (GDE_SNAPSHOT_DIR=folder).
function runSnapshot() {
  setTimeout(async () => {
    const dir = process.env.GDE_SNAPSHOT_DIR;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ hudVisible: shared.hudWin?.isVisible(), game: shared.game, hudBounds: shared.hudWin?.getBounds() }));
    if (process.env.GDE_SNAPSHOT_ITEM) {
      itemWindow.showItem(fs.readFileSync(process.env.GDE_SNAPSHOT_ITEM, 'utf8'));
      await new Promise((r) => setTimeout(r, 2500));
    }
    if (process.env.GDE_SNAPSHOT_PRICE) {
      priceWindow.showPrice(fs.readFileSync(process.env.GDE_SNAPSHOT_PRICE, 'utf8'), true);
      await new Promise((r) => setTimeout(r, Number(process.env.GDE_SNAPSHOT_PRICE_WAIT || 9000)));
    }
    if (process.env.GDE_SNAPSHOT_TIP && shared.priceWin) {
      const tip = fs.readFileSync(process.env.GDE_SNAPSHOT_TIP, 'utf8');
      await shared.priceWin.webContents.executeJavaScript(`window.exilado.price.tip(${tip}, 260)`);
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (process.env.GDE_SNAPSHOT_MACROS) {
      if (!shared.macroWin) macroMenu.createMacroWindow();
      await overlays.whenOverlayReady(shared.macroWin, '.menu');
      macroMenu.markMacroShown();
      overlays.send(shared.macroWin, 'macros:show', macroMenu.macroItems());
      macroMenu.placeMacroWindow();
      shared.macroWin.showInactive();
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (process.env.GDE_SNAPSHOT_REGEX) {
      if (!shared.regexWin) regexMenu.createRegexWindow();
      await overlays.whenOverlayReady(shared.regexWin, '.menu');
      regexMenu.markRegexShown();
      shared.regexWin.setSize(menuWidth(), 420);
      applyZoom(shared.regexWin);
      overlays.send(shared.regexWin, 'regex:show', { items: regexMenu.regexItems(), last: null });
      if (process.env.GDE_SNAPSHOT_REGEX === 'sub') {
        await new Promise((r) => setTimeout(r, 600));
        overlays.send(shared.regexWin, 'regex:key', '2');
      }
      shared.regexWin.setPosition(200, 200);
      shared.regexWin.showInactive();
      await new Promise((r) => setTimeout(r, 1500));
    }
    for (const [name, win] of overlays.namedWindows()) {
      if (!win) continue;
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir, name + '.png'), img.toPNG());
      } catch (err) {
        fs.writeFileSync(path.join(dir, name + '.err.txt'), String(err));
      }
    }
    for (const route of (process.env.GDE_SNAPSHOT_ROUTES || '').split(',').filter(Boolean)) {
      await shared.mainWin.webContents.executeJavaScript(`location.hash = '#/${route}'`);
      await new Promise((r) => setTimeout(r, 1500));
      const img = await shared.mainWin.webContents.capturePage();
      fs.writeFileSync(path.join(dir, 'main-' + route.replace(/[^a-z0-9]+/gi, '-') + '.png'), img.toPNG());
    }
    app.quit();
  }, Number(process.env.GDE_SNAPSHOT_DELAY || 5000));
}

Object.assign(exports, { runSnapshot });
