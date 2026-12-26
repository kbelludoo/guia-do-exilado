'use strict';
// One key press = one picture of the game window, read once and only shown to the player.
// No click, no key sent, no timer reading the screen again.
const fs = require('node:fs');
const path = require('node:path');
const { app, desktopCapturer, ipcMain, screen } = require('electron');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { RENDERER_DIR } = require('../app/constants.cjs');
const { foregroundInfo, gameClientRect } = require('../app/win32.cjs');
const { experimental, isRewardsScanOn } = require('./experimental.cjs');
const { recognize, startOcr, stopOcr } = require('./ocr.cjs');
const { findIconsOffThread, stopIconWorker } = require('./icon-search.cjs');
const { panelRegion, namesRegion, classifyScreen, ritualGrid, wellSlot, rewardsPayload } = require('./scan-parse.cjs');
const { sideBand, ultrawideMode } = require('../windowing/ultrawide.cjs');
const rewardsWindow = require('./rewards-window.cjs');

const KEEP_CAPTURES = 10;
const JPEG_QUALITY = 92;
// The page compares the item's art at this size.
const SLOT_PX = { width: 120, height: 210 };

let busy = false;
let step = 'read';
let turn = 0;

const show = (payload) => rewardsWindow.showRewards(payload, turn);
const closed = () => turn !== rewardsWindow.closeCount();

// Physical pixels of the game's inside, cut from a picture of its screen.
async function captureGame() {
  const px = gameClientRect();
  if (!px) return null;
  const dip = screen.screenToDipRect(null, px);
  const display = screen.getDisplayMatching(dip);
  const sf = display.scaleFactor || 1;
  const size = { width: Math.round(display.bounds.width * sf), height: Math.round(display.bounds.height * sf) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size, fetchWindowIcons: false });
  const src = sources.find((s) => String(s.display_id) === String(display.id)) || (sources.length === 1 ? sources[0] : null);
  if (!src || src.thumbnail.isEmpty()) return null;
  const full = src.thumbnail.getSize();
  const k = full.width / display.bounds.width;
  const x = Math.max(0, Math.round((dip.x - display.bounds.x) * k));
  const y = Math.max(0, Math.round((dip.y - display.bounds.y) * k));
  const rect = { x, y, width: Math.min(full.width - x, Math.round(dip.width * k)), height: Math.min(full.height - y, Math.round(dip.height * k)) };
  if (rect.width < 100 || rect.height < 100) return null;
  return src.thumbnail.crop(rect);
}

async function ritualItems(panel, region, grid) {
  try {
    const found = await findIconsOffThread({
      bitmap: panel,
      imgW: region.width,
      imgH: region.height,
      grid: { ...grid, x: grid.x - region.x, y: grid.y - region.y },
      rendererDir: RENDERER_DIR,
      log: dlog,
    });
    return found.items.map((i) => ({ ...i, x: i.x + region.x, y: i.y + region.y }));
  } catch (err) {
    dlog('recompensas: ícones não lidos', { msg: err.message });
    return [];
  }
}

// The item's picture in the Well, for telling its class when the options do not.
function slotPicture(img, header) {
  const { width, height } = img.getSize();
  const rect = wellSlot(header, width, height);
  if (!rect) return null;
  const small = img.crop(rect).resize({ ...SLOT_PX, quality: 'good' });
  const size = small.getSize();
  return { w: size.width, h: size.height, bgra: new Uint8Array(small.toBitmap()) };
}

function saveCapture(img, result) {
  try {
    const dir = path.join(app.getPath('userData'), 'rewards-scan');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(path.join(dir, `scan-${stamp}.jpg`), img.toJPEG(JPEG_QUALITY));
    fs.writeFileSync(path.join(dir, `scan-${stamp}.json`), JSON.stringify({ ...result, slot: undefined }));
    const old = fs.readdirSync(dir).filter((f) => /^scan-.*\.(png|jpg|json)$/.test(f)).sort().reverse().slice(KEEP_CAPTURES * 2);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  } catch (err) {
    dlog('recompensas: captura não salva', { msg: err.message });
  }
}

function showStep(next) {
  step = next;
  return show(rewardsPayload({ kind: 'progress', step }));
}

// Text of one part of the picture, in pixels of the whole picture.
async function readText(img, region, bitmap = img.crop(region).toBitmap()) {
  const lang = shared.config?.ui?.gameNames === 'pt' ? 'pt' : 'en';
  const ocr = await recognize(bitmap, region.width, region.height, lang, app.getPath('temp'));
  return { ...ocr, lines: ocr.lines.map((l) => ({ ...l, x: l.x + region.x, y: l.y + region.y })) };
}

// Fire and other effects behind the Remnant's book make the reader tilt or lose its lines: the same picture is read again, names only.
async function remnantAgain(img, imgW, imgH, left, first) {
  const names = await readText(img, namesRegion(imgW, imgH, left));
  const again = names.ok ? classifyScreen(names.lines, imgH, left) : first;
  return again.kind === 'remnant' && again.lines.length >= first.lines.length ? again : first;
}

// One picture → what the page shows. mark(name) times each part for the log.
async function readPanel(img, mark) {
  const { width: imgW, height: imgH } = img.getSize();
  const left = sideBand(imgW, imgH, ultrawideMode(shared.config));
  const region = panelRegion(imgW, imgH, left);
  const panel = img.crop(region).toBitmap();
  mark('recorte');
  const ocr = await readText(img, region, panel);
  mark('texto');
  if (!ocr.ok) return rewardsPayload({ error: ocr.error, imgW, imgH });
  const read = classifyScreen(ocr.lines, imgH, left);
  const found = read.kind === 'ritual' || read.kind === 'well' ? read : await remnantAgain(img, imgW, imgH, left, read);
  const base = { kind: found.kind, imgW, imgH, left, lines: found.lines };
  if (found.kind === 'well') return rewardsPayload({ ...base, header: found.header, slot: slotPicture(img, found.header) });
  if (found.kind !== 'ritual') return rewardsPayload(base);
  await showStep('items');
  if (closed()) return rewardsPayload(base);
  const grid = ritualGrid(found.header, imgW, imgH, experimental().ritualGrid, left);
  const items = await ritualItems(panel, region, grid);
  mark('itens');
  return rewardsPayload({ ...base, items, grid });
}

async function scanOnce() {
  if (busy) {
    // Closed with Esc and pressed again: the reading still running shows after all.
    turn = rewardsWindow.closeCount();
    void show(rewardsPayload({ kind: 'progress', step, busy: true }));
    return dlog('recompensas: tecla ignorada', { motivo: 'lendo' });
  }
  if (!foregroundInfo().poeFocused) return dlog('recompensas: tecla ignorada', { motivo: 'jogo sem foco' });
  busy = true;
  turn = rewardsWindow.closeCount();
  const t0 = Date.now();
  const ms = {};
  const mark = (name) => (ms[name] = Date.now() - t0);
  try {
    // The pill replaces the last result before the picture; it sits above the part that is read (PANEL.top).
    await showStep('read');
    await rewardsWindow.whenPainted();
    mark('aviso');
    if (closed()) return dlog('recompensas: fechada antes da foto');
    const img = await captureGame();
    mark('foto');
    if (!img) {
      await show(rewardsPayload({ error: 'capture' }));
      return dlog('recompensas: captura falhou');
    }
    if (closed()) return dlog('recompensas: fechada antes de ler');
    const payload = await readPanel(img, mark);
    await show(payload);
    mark('total');
    dlog('recompensas: leitura', { tipo: payload.kind, linhas: payload.lines.length, itens: payload.items.length, ms, erro: payload.error || '-' });
    if (experimental().saveCaptures) saveCapture(img, payload);
  } catch (err) {
    dlog('recompensas: erro', { msg: err.message });
    await show(rewardsPayload({ error: 'failed' })).catch(() => undefined);
  } finally {
    busy = false;
  }
}

let prepared = false;

// Opens the text reader, the icons and the hidden page ahead of the first key press. Nothing is read from the screen here.
function prepareRewardsScan() {
  if (prepared) return;
  prepared = true;
  startOcr(app.getPath('temp'));
  rewardsWindow.warmRewards().catch(() => undefined);
  findIconsOffThread({ bitmap: null, rendererDir: RENDERER_DIR, log: dlog }).catch((err) => dlog('recompensas: ícones não lidos', { msg: err.message }));
}

function stopRewardsScan() {
  prepared = false;
  stopOcr();
  stopIconWorker();
}

function registerRewardsIpc() {
  // The page closes its own error pill after a few seconds; a reading in progress keeps the window.
  ipcMain.on('rscan:close', () => {
    if (!busy) rewardsWindow.hideRewards();
  });
  ipcMain.on('rscan:painted', () => rewardsWindow.painted());
}

const rewardsScanOn = () => isRewardsScanOn(shared.config);

module.exports = { scanOnce, registerRewardsIpc, rewardsScanOn, prepareRewardsScan, stopRewardsScan };
