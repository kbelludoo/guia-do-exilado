'use strict';
const { JsonStore } = require('../host-files/store.cjs');
const { screen, BrowserWindow, ipcMain } = require('electron');
const { isKeyDown } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { DRAG_MS, PRELOAD } = require('../app/constants.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { kindZoom, applyZoom } = require('./zoom.cjs');
const overlays = require('./overlays.cjs');
const { showOverlay, hideOverlay } = require('./overlay-show.cjs');
const { uiArea } = require('./game-place.cjs');
const { anchorFrom, boundsFrom, clampRect, keepUnder, readAnchor, cleanSize, maxHeight } = require('./widget-place.cjs');

const WIDGET_KINDS = ['alarm', 'note'];

// Window widths at 1080p before the capsules (0.12.2 and older): only to read positions saved back then.
const OLD_WIDTH = { alarm: 237, note: 230 };
const OLD_ZOOM = 0.906;
const widgetWins = shared.widgetWins;
const widgetShown = {};
const widgetDrag = {};
const widgetSize = { alarm: cleanSize(), note: cleanSize() };
const widgetAnchor = {};
let widgetStore = null;
let widgetPos = {};
let widgetState = null;

function loadWidgetPositions(dataDir) {
  widgetStore = new JsonStore(dataDir, 'widgets');
  widgetPos = widgetStore.read() || {};
}

const areaOf = (b) => screen.getDisplayMatching({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(1, b.width), height: Math.max(1, b.height) }).bounds;

function widgetDefaultAnchor(kind) {
  const area = uiArea(screen.getPrimaryDisplay().bounds);
  const z = kindZoom(kind);
  return kind === 'alarm'
    ? { x: Math.round(area.x + area.width - 18 * z), y: Math.round(area.y + 70 * z), right: true }
    : { x: Math.round(area.x + 18 * z), y: Math.round(area.y + 108 * z), right: false };
}

function screenSize(kind) {
  const z = kindZoom(kind);
  return { width: Math.ceil(widgetSize[kind].width * z), height: Math.ceil(widgetSize[kind].height * z) };
}

// The whole screen, not the work area: the game covers the taskbar. A monitor unplugged or a lower resolution must not leave it outside.
function shownBounds(kind) {
  const b = boundsFrom(widgetAnchor[kind], screenSize(kind));
  return clampRect(b, areaOf(b));
}

// An open capsule that would leave the screen is pulled back; the anchor stays, so it closes where it was.
function placeWidget(kind) {
  const win = widgetWins[kind];
  if (!win || win.isDestroyed()) return;
  // setPosition on scaled monitors makes the window grow.
  win.setBounds(widgetDrag[kind] ? boundsFrom(widgetAnchor[kind], screenSize(kind)) : shownBounds(kind));
}

function sendWidgetState(kind) {
  if (!widgetState || !widgetAnchor[kind]) return;
  const area = areaOf(boundsFrom(widgetAnchor[kind], screenSize(kind)));
  overlays.send(widgetWins[kind], 'widgets:state', { ...widgetState, right: !!widgetAnchor[kind].right, maxHeight: maxHeight(area, kindZoom(kind)) });
}

function createWidgetWindow(kind) {
  widgetAnchor[kind] = readAnchor(widgetPos[kind], Math.round((OLD_WIDTH[kind] * kindZoom(kind)) / OLD_ZOOM), areaOf) || widgetDefaultAnchor(kind);
  const win = new BrowserWindow({
    ...shownBounds(kind),
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false, // clicking the widget does not take focus from the game
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    // Not throttled: OBS shows the widget even while hidden and needs its size.
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  // Own origin per widget: Chromium zoom is per origin.
  win.loadURL(overlays.overlayUrl('widget/' + kind, kind));
  win.webContents.on('did-finish-load', () => applyZoom(win));
  win.on('closed', () => {
    widgetWins[kind] = null;
    widgetShown[kind] = false;
  });
  widgetWins[kind] = win;
}

// The side comes from where the capsule was dropped: closing it must not move it.
function saveWidgetPosition(kind) {
  const win = widgetWins[kind];
  if (!win || win.isDestroyed() || !widgetStore) return;
  const b = shownBounds(kind);
  const area = areaOf(b);
  const closed = Math.ceil(cleanSize().height * kindZoom(kind));
  // A tall open note dropped low keeps the height where it was dropped, for when it closes.
  widgetAnchor[kind] = { ...anchorFrom(b, area), y: clampRect({ ...b, y: widgetAnchor[kind].y, height: closed }, area).y };
  widgetPos[kind] = { ...widgetAnchor[kind] };
  widgetStore.write(widgetPos);
  sendWidgetState(kind);
  placeWidget(kind);
}

// A ringing alarm always shows.
function evalWidgets(fg = shared.lastFg) {
  if (!widgetState || shared.quitting) return;
  const inGame = !fg.available || fg.poeFocused || BrowserWindow.getFocusedWindow() !== null;
  const ringing = widgetState.alarms.some((a) => a.state === 'ringing');
  const want = {
    alarm: !!widgetState.alarmOverlay && widgetState.alarms.length > 0 && (inGame || ringing),
    note: widgetState.notes.length > 0 && inGame,
  };
  const hasContent = { alarm: !!widgetState.alarmOverlay && widgetState.alarms.length > 0, note: widgetState.notes.length > 0 };
  for (const kind of WIDGET_KINDS) {
    let win = widgetWins[kind];
    if (win && win.isDestroyed()) win = widgetWins[kind] = null;
    // Created (hidden if need be) as soon as there is content, so OBS gets its size; with none the window is closed.
    if (!win) {
      if (!hasContent[kind]) continue;
      createWidgetWindow(kind);
      win = widgetWins[kind];
    } else if (!hasContent[kind] && !want[kind] && !widgetDrag[kind]) {
      widgetWins[kind] = null;
      widgetShown[kind] = false;
      win.destroy();
      continue;
    }
    const visible = want[kind] || !!widgetDrag[kind];
    if (visible !== !!widgetShown[kind]) {
      widgetShown[kind] = visible;
      if (visible) showOverlay(win);
      else {
        hideOverlay(win);
        // A hidden window gets no mouseleave, and the capsule would come back open.
        win.webContents.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 });
      }
    }
  }
}

function widgetHasContent(kind) {
  if (!widgetState) return false;
  return kind === 'alarm' ? !!widgetState.alarmOverlay && widgetState.alarms.length > 0 : widgetState.notes.length > 0;
}

// The game may put itself on top again when focused.
function raiseShownWidgets() {
  for (const k of WIDGET_KINDS) if (widgetShown[k] && widgetWins[k] && !widgetWins[k].isDestroyed()) widgetWins[k].moveTop();
}

function registerWidgetIpc() {
  ipcMain.on('widgets:state', (_e, state) => {
    // evalWidgets runs every second and reads both lists.
    widgetState = state && typeof state === 'object' && Array.isArray(state.alarms) && Array.isArray(state.notes) ? state : null;
    for (const kind of WIDGET_KINDS) sendWidgetState(kind);
    evalWidgets();
  });
  ipcMain.on('widgets:ready', (e) => {
    const kind = WIDGET_KINDS.find((k) => widgetWins[k] && !widgetWins[k].isDestroyed() && widgetWins[k].webContents === e.sender);
    if (kind) sendWidgetState(kind);
    overlays.send(shared.mainWin, 'widgets:request-state', null);
  });
  ipcMain.on('widgets:command', (_e, cmd) => {
    dlog('widget-clique', { tipo: String(cmd?.type || '') });
    overlays.send(shared.mainWin, 'widgets:command', cmd);
  });
  ipcMain.on('widget:size', (_e, kind, width, height) => {
    if (!WIDGET_KINDS.includes(kind)) return;
    widgetSize[kind] = cleanSize(width, height);
    placeWidget(kind);
  });
  ipcMain.on('widget:drag-start', (_e, kind) => {
    if (!WIDGET_KINDS.includes(kind)) return;
    const win = widgetWins[kind];
    if (!win || win.isDestroyed()) return;
    if (widgetDrag[kind]) {
      clearInterval(widgetDrag[kind]);
      widgetDrag[kind] = null;
    }
    // Drags the anchor, not the window, starting from where the capsule is seen: it may be pulled back from the edge.
    const cur = screen.getCursorScreenPoint();
    const b = shownBounds(kind);
    const from = { x: widgetAnchor[kind].right ? b.x + b.width : b.x, y: b.y, right: widgetAnchor[kind].right };
    widgetAnchor[kind] = from;
    let last = null;
    const t0 = Date.now();
    const stop = () => {
      clearInterval(widgetDrag[kind]);
      widgetDrag[kind] = null;
      saveWidgetPosition(kind);
    };
    widgetDrag[kind] = setInterval(() => {
      if (win.isDestroyed()) return stop();
      if (Date.now() - t0 > 250 && !isKeyDown(0x01)) return stop();
      const p = screen.getCursorScreenPoint();
      const size = screenSize(kind);
      if (last && p.x === last.x && p.y === last.y && size.width === last.width && size.height === last.height) return;
      last = { ...p, ...size };
      widgetAnchor[kind] = keepUnder({ ...from, x: from.x + p.x - cur.x, y: from.y + p.y - cur.y }, size, p);
      placeWidget(kind);
    }, DRAG_MS);
  });
  ipcMain.on('widget:reset-position', (_e, kind) => {
    if (!WIDGET_KINDS.includes(kind)) return;
    delete widgetPos[kind];
    if (widgetStore) widgetStore.write(widgetPos);
    widgetAnchor[kind] = widgetDefaultAnchor(kind);
    sendWidgetState(kind);
    placeWidget(kind);
  });
  ipcMain.on('widget:drag-end', (_e, kind) => {
    if (!WIDGET_KINDS.includes(kind)) return;
    if (!widgetDrag[kind]) return;
    clearInterval(widgetDrag[kind]);
    widgetDrag[kind] = null;
    saveWidgetPosition(kind);
  });
}

function resizeWidgets() {
  for (const kind of WIDGET_KINDS) {
    const win = widgetWins[kind];
    if (!win || win.isDestroyed()) continue;
    applyZoom(win);
    sendWidgetState(kind);
    placeWidget(kind);
  }
}

Object.assign(exports, { resizeWidgets, evalWidgets, raiseShownWidgets, loadWidgetPositions, registerWidgetIpc, widgetHasContent });
