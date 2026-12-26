// Usage: npm run test:app-windows
// Main process pieces around the windows: the clipboard pause after a paste, crashed pages, new screens, where the
// price card goes and the files sent to the overlays. Electron, Win32 and the windows are faked.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { collector, requireMain, ROOT } from './fixtures/test-harness.mjs';

const { ok, same, done } = collector('janelas');
const require = createRequire(import.meta.url);
const shared = require('../main/src/app/shared.cjs');
const real = ['app/shared.cjs'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Clipboard after a pasted search (clipboard-watch.cjs) ----------
{
  const ITEM = 'Item Class: Rings\r\nRarity: Rare\r\nFoo Band\r\nRuby Ring\r\n';
  const clip = { seq: 1, text: '' };
  const wait = { age: -1, pending: null };
  const calls = [];
  const watch = requireMain('shortcuts/clipboard-watch.cjs', {
    electron: { clipboard: { readText: async () => clip.text } },
    real: [...real, 'app/item-text.cjs'],
    stubs: {
      'app/win32.cjs': { clipboardSequence: () => clip.seq, foregroundInfo: () => ({ poeFocused: true }), isKeyDown: () => false, COPY_WAIT_MS: 1000 },
      'windowing/price-window.cjs': {
        priceRequestAge: () => wait.age,
        hasPendingPrice: () => !!wait.pending,
        takePendingPrice: () => {
          const p = wait.pending;
          wait.pending = null;
          return p;
        },
      },
      'windowing/compare-window.cjs': { compareRequestAge: () => -1, hasPendingCompare: () => false, takePendingCompare: () => null },
    },
    calls,
  });
  const opened = () => calls.filter(([, fn]) => fn === 'showPrice').length;
  const copy = async (text) => {
    clip.text = text;
    clip.seq++;
    await watch.clipboardTick();
  };
  shared.suppressClipUntil = Date.now() + 60_000;
  await copy('"busca colada"');
  await copy(ITEM);
  same(opened(), 0, 'pausa: sem pedido de preço nada abre');
  wait.age = 10;
  wait.pending = { until: Date.now() + 5000, locked: true };
  await copy('"busca colada"');
  ok(wait.pending !== null, 'pausa: o texto colado pelo app não cancela o preço que espera o item');
  await copy(ITEM);
  same(opened(), 1, 'pausa: a cópia que o jogador pediu abre o preço');
  // The player's old clipboard put back after a macro (often the last item) is never priced.
  wait.pending = { until: Date.now() + 5000, locked: true };
  await watch.noteOwnWrite(Promise.resolve().then(() => ((clip.text = ITEM), { seq: ++clip.seq, text: ITEM })));
  await watch.clipboardTick();
  same([opened(), wait.pending !== null], [1, true], 'pausa: o item antigo devolvido depois de uma macro não abre o preço');
  shared.suppressClipUntil = 0;

  // The Ctrl key is only polled with the game in front.
  const intervals = new Map();
  let next = 1;
  const saved = [globalThis.setInterval, globalThis.clearInterval];
  globalThis.setInterval = (_fn, ms) => (intervals.set(next, ms), next++);
  globalThis.clearInterval = (id) => void intervals.delete(id);
  const running = () => [...intervals.values()].sort((a, b) => a - b);
  shared.config = { itemInfo: { enabled: true } };
  shared.hotkeysActive = false;
  watch.startClipboardWatch();
  same(running(), [200], 'tecla Ctrl: fora do jogo não é lida');
  shared.hotkeysActive = true;
  watch.syncCtrlPoll();
  same(running(), [25, 200], 'tecla Ctrl: lida com o jogo na frente');
  watch.stopClipboardWatch();
  same(running(), [], 'tecla Ctrl: parar a área de transferência para os dois');
  watch.startClipboardWatch();
  same(running(), [25, 200], 'tecla Ctrl: ligar já dentro do jogo');
  watch.stopClipboardWatch();
  [globalThis.setInterval, globalThis.clearInterval] = saved;
  shared.hotkeysActive = false;
}

// ---------- Crashed page (crash-reload.cjs) ----------
{
  const calls = [];
  const { reloadOnCrash, RELOAD_GAP_MS } = requireMain('windowing/crash-reload.cjs', { electron: {}, real: [...real, 'app/lang.cjs'], calls });
  const waits = [];
  const savedTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => (waits.push(ms), fn());
  const loads = [];
  let crash = null;
  const win = { isDestroyed: () => false, loadURL: async (url) => void loads.push(url), webContents: { on: (_ev, fn) => (crash = fn) } };
  reloadOnCrash(win, 'hud', () => 'gde://overlay/index.html#/hud');
  crash({}, { reason: 'crashed' });
  crash({}, { reason: 'crashed' });
  same(loads, ['gde://overlay/index.html#/hud', 'gde://overlay/index.html#/hud'], 'página travada: carrega o endereço completo de novo');
  ok(waits[0] === 0 && waits[1] > RELOAD_GAP_MS - 1000 && waits[1] <= RELOAD_GAP_MS, 'página travada: a segunda vez espera');
  shared.quitting = true;
  crash({}, { reason: 'killed' });
  same(loads.length, 2, 'página travada: fechando o app não recarrega');
  shared.quitting = false;
  globalThis.setTimeout = savedTimeout;

  const savedNow = Date.now;
  let clock = savedNow();
  Date.now = () => clock;
  globalThis.setTimeout = (fn, ms) => ((clock += ms), fn());
  const notices = () => calls.filter(([, fn]) => fn === 'notify').length;
  loads.length = 0;
  reloadOnCrash(win, 'hud', () => 'x');
  for (let i = 0; i < 10; i++) crash({}, { reason: 'crashed' }), (clock += 1000);
  same([loads.length, notices()], [2, 1], 'página que sempre trava: para na terceira queda seguida e avisa uma vez');
  loads.length = 0;
  reloadOnCrash(win, 'hud', () => 'x');
  for (let i = 0; i < 10; i++) crash({}, { reason: 'crashed' }), (clock += 10 * 60_000);
  same([loads.length, notices()], [10, 1], 'quedas longe uma da outra: sempre recarrega');
  Date.now = savedNow;
  globalThis.setTimeout = savedTimeout;
}

// ---------- New resolution or monitor (refit.cjs) ----------
{
  const on = {};
  const calls = [];
  const refit = requireMain('windowing/refit.cjs', {
    electron: { screen: { on: (ev, fn) => (on[ev] = fn) } },
    real,
    stubs: { 'windowing/overlays.cjs': { overlayWindows: () => ['a', 'b'] } },
    calls,
  });
  refit.watchScreens();
  const names = () => calls.map(([, fn]) => fn);
  on['display-metrics-changed']({}, {}, ['workArea']);
  await sleep(600);
  same(names(), [], 'tela: a barra de tarefas sumindo não mexe nas janelas');
  on['display-removed']();
  on['display-metrics-changed']({}, {}, ['bounds', 'workArea']);
  await sleep(600);
  same(names().filter((n) => n === 'applyZoom').length, 2, 'tela: cada janela recebe o zoom novo uma vez');
  same(names().filter((n) => n === 'refitHud').length, 1, 'tela: o HUD volta para dentro da tela');
}

// ---------- Two monitors: area layouts after a smaller screen (layout-window.cjs) and OBS layers (obs-mirror.cjs) ----------
{
  const small = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const big = { bounds: { x: 0, y: 0, width: 3840, height: 1080 }, workArea: { x: 0, y: 0, width: 3840, height: 1040 } };
  let display = small;
  let savedAt = null;
  let nearest = () => display;
  const mouse = () => ({ x: 0, y: 0, mouse: true });
  const drag = requireMain('windowing/overlay-drag.cjs', { electron: { screen: { getDisplayNearestPoint: (p) => nearest(p), getCursorScreenPoint: mouse }, ipcMain: { on() {} } }, real });
  const layouts = requireMain('windowing/layout-window.cjs', {
    electron: { screen: { getDisplayNearestPoint: (p) => nearest(p), getCursorScreenPoint: mouse }, ipcMain: { on() {} } },
    real: [...real],
    stubs: {
      'windowing/zoom.cjs': { kindZoom: () => 1 },
      'app/win32.cjs': { foregroundInfo: () => ({ poeFocused: true }) },
      'windowing/overlay-drag.cjs': { ...drag, savedPos: () => savedAt },
      'windowing/game-place.cjs': { uiWorkArea: (d) => d.workArea },
    },
  });
  let bounds = { x: 2100, y: 300, width: 370, height: 440 };
  shared.layoutWin = { isDestroyed: () => false, getBounds: () => bounds, setBounds: (b) => (bounds = b) };
  layouts.resizeLayoutWindow();
  same(bounds, { x: 1550, y: 300, width: 370, height: 440 }, 'tela menor: os layouts da área voltam para dentro dela');
  // Open while the big screen goes away and comes back: it returns to where the player left it.
  display = big;
  savedAt = { x: 2100, y: 300 };
  Object.assign(shared.layoutWin, { __ready: true, showInactive() {}, hide() {} });
  await layouts.toggleLayouts();
  const seen = [bounds.x];
  for (const d of [small, big]) {
    display = d;
    layouts.resizeLayoutWindow();
    seen.push(bounds.x);
  }
  same(seen, [2100, 1550, 2100], 'tela grande de volta: os layouts abertos voltam para onde o jogador deixou');
  // Never moved by the player: it stays in its monitor, wherever the mouse is.
  savedAt = null;
  bounds = { x: 1550, y: 300, width: 370, height: 440 };
  const second = { bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } };
  nearest = (p) => (p.mouse || p.x >= 1920 ? second : small);
  layouts.resizeLayoutWindow();
  same(bounds.x, 1550, 'layouts sem posição salva: mudar o tamanho não troca de monitor');
  layouts.closeLayouts();
  shared.layoutWin = null;
}
{
  const [left, right] = [0, 1920].map((x) => ({ bounds: { x, y: 0, width: 1920, height: 1080 } }));
  const page = (id, b, url) => ({
    id,
    webContents: { getURL: () => url, on() {} },
    getBounds: () => b,
    getBackgroundColor: () => '#000',
    getNativeWindowHandle: () => null,
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isMaximized: () => false,
    isFullScreen: () => false,
    isFocused: () => true,
    on() {},
  });
  const main = page(1, { x: 300, y: 100, width: 1320, height: 820 }, 'gde://overlay/index.html#/campanha');
  const card = page(2, { x: 2000, y: 50, width: 400, height: 300 }, 'gde://overlay/index.html#/price');
  const hud = page(3, { x: 500, y: 20, width: 600, height: 80 }, 'gde://overlay/index.html#/timer');
  const wins = [main, card, hud];
  const on = {};
  const layers = {};
  let game = right.bounds;
  let tick;
  const obs = requireMain('server/obs-mirror.cjs', {
    electron: {
      app: { on() {} },
      ipcMain: { on: (k, fn) => (on[k] = fn), handle() {} },
      screen: { getPrimaryDisplay: () => left, getDisplayMatching: (b) => (b.x >= 1920 ? right : left) },
      BrowserWindow: { getAllWindows: () => wins, getFocusedWindow: () => main, fromWebContents: (w) => w, fromId: () => null },
    },
    real,
    stubs: { 'app/win32.cjs': { windowZOrder: () => null, isKeyDown: () => false }, 'windowing/game-place.cjs': { gameBounds: () => game }, 'server/obs-focus.cjs': { obsFocusAllows: () => true } },
  });
  shared.config = { obs: { enabled: true, key: 'k' } };
  shared.mainWin = main;
  shared.obs = { running: true, hasClients: true, setLayer: (name, r) => (layers[name] = r.x), ...Object.fromEntries(['start', 'stop', 'setScreen', 'hideLayer', 'removeLayer', 'publishApp', 'publishCursor'].map((k) => [k, () => undefined])) };
  const savedInterval = globalThis.setInterval;
  globalThis.setInterval = (fn) => ((tick ??= fn), 0);
  obs.registerObsIpc();
  obs.syncObsServer({ obs: { key: 'k' } });
  tick();
  for (const w of wins) on['obs:app-event']({ sender: w }, { base: '', event: { type: 2 } });
  tick();
  same(layers, { main: 300, w2: 80, w3: 500 }, 'OBS com dois monitores: o cartão conta do monitor do jogo; a janela do app e o HUD deixados no outro contam dele');
  game = left.bounds;
  tick();
  same(layers, { main: 300, w2: 2000, w3: 500 }, 'OBS com o jogo no monitor principal: o que está no outro monitor fica fora da imagem');
  globalThis.setInterval = savedInterval;
  shared.obs = null;
  shared.mainWin = null;
}

// ---------- Price and compare cards beside the game's panel (game-place.cjs) ----------
{
  let client = null;
  const place = requireMain('windowing/game-place.cjs', {
    electron: { screen: { screenToDipRect: (_w, r) => r } },
    real: [...real, 'windowing/ultrawide.cjs'],
    stubs: { 'app/win32.cjs': { gameClientRect: () => client } },
  });
  shared.config = {};
  const full = { x: 0, y: 0, width: 2560, height: 1440 };
  const panel = (h) => Math.round(h * (986 / 1600));
  same(place.besidePanel({ x: 2000, y: 500 }, full, 500), { x: 2560 - panel(1440) - 500, y: 0 }, 'cartão: sem a janela do jogo usa a tela');
  client = full;
  same(place.besidePanel({ x: 300, y: 500 }, full, 500), { x: panel(1440), y: 0 }, 'cartão: jogo em tela cheia, lado esquerdo');
  client = { x: 300, y: 200, width: 1600, height: 900 };
  same(place.besidePanel({ x: 1700, y: 600 }, full, 500), { x: 1900 - panel(900) - 500, y: 200 }, 'cartão: jogo em janela, ao lado do inventário da janela');
  same(place.besidePanel({ x: 2400, y: 600 }, full, 500), { x: 2560 - panel(1440) - 500, y: 0 }, 'cartão: mouse fora da janela do jogo usa a tela');
}

// ---------- Files sent to the overlays (file-types.cjs) ----------
{
  const { FILE_TYPES, fileType } = require('../main/src/app/file-types.cjs');
  const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => path.extname(e.name).toLowerCase()) : []);
  const found = new Set([...walk(path.join(ROOT, 'renderer', 'public')), ...walk(path.join(ROOT, 'dist', 'guia-do-exilado', 'browser')), '.html', '.js', '.css', '.woff', '.woff2']);
  same([...found].filter((ext) => !(ext in FILE_TYPES)), [], 'arquivos: todo tipo de arquivo da tela tem o seu tipo');
  same([fileType('a/B.JPG'), fileType('x.bin')], ['image/jpeg', 'application/octet-stream'], 'arquivos: tipo pelo nome');
}

done();
