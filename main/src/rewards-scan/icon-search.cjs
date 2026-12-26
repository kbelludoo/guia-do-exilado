'use strict';
// Main-thread side of the icon worker: the search and the icon decoding never block Electron's main thread.
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const TIMEOUT_MS = 20_000;
// Unpacked from the app archive (package.json asarUnpack) so the worker thread can load it.
const WORKER_FILE = path.join(__dirname, 'icon-worker.cjs').replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
const ICON_PATH = /^icons\/ninja\/[a-z0-9-]+\.png$/;

let worker = null;
let iconsSent = false;
let nextId = 0;

function stopIconWorker() {
  const w = worker;
  worker = null;
  iconsSent = false;
  if (w) void w.terminate().catch(() => undefined);
}

function ensureWorker(log) {
  if (worker) return worker;
  const w = new Worker(WORKER_FILE);
  w.unref();
  w.on('error', (err) => {
    log('recompensas: erro na busca de ícones', { msg: String(err?.message || err) });
    if (worker === w) stopIconWorker();
  });
  w.on('exit', () => {
    if (worker === w) {
      worker = null;
      iconsSent = false;
    }
  });
  worker = w;
  return w;
}

// The app's poe.ninja icons (file name starts with the poe.ninja page), read without blocking; decoded in the worker.
async function readIcons(rendererDir) {
  const map = JSON.parse(await fs.promises.readFile(path.join(rendererDir, 'data', 'icons.json'), 'utf8'));
  const entries = Object.entries(map.names || {}).filter(([, rel]) => typeof rel === 'string' && ICON_PATH.test(rel));
  const icons = await Promise.all(
    entries.map(([name, rel]) =>
      fs.promises
        .readFile(path.join(rendererDir, rel))
        .then((png) => ({ name, cat: rel.slice(12).split('-')[0], png: new Uint8Array(png) }))
        .catch(() => null),
    ),
  );
  return icons.filter(Boolean);
}

function ask(w, msg, transfer) {
  return new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      clearTimeout(timer);
      w.off('message', onMessage);
      w.off('error', onError);
      w.off('exit', onExit);
      fn(value);
    };
    const onMessage = (m) => {
      if (m?.id !== msg.id) return;
      if (m.error) finish(reject, new Error(m.error));
      else finish(resolve, { items: Array.isArray(m.items) ? m.items : [], templates: m.templates || 0 });
    };
    const onError = (err) => finish(reject, err);
    const onExit = (code) => finish(reject, new Error(`worker exit ${code}`));
    const timer = setTimeout(() => {
      stopIconWorker();
      finish(reject, new Error('timeout'));
    }, TIMEOUT_MS);
    w.on('message', onMessage);
    w.on('error', onError);
    w.on('exit', onExit);
    w.postMessage(msg, transfer);
  });
}

// bitmap = BGRA Buffer of the panel, or null to only prepare the icons. Resolves { items, templates }.
async function findIconsOffThread({ bitmap, imgW, imgH, grid, rendererDir, log }) {
  const w = ensureWorker(log);
  const icons = iconsSent ? null : await readIcons(rendererDir);
  if (icons && !icons.length) throw new Error('no icons');
  if (worker !== w) throw new Error('worker restarted');
  // Own copy: Electron's buffers cannot always be moved to another thread.
  const bgra = bitmap ? new Uint8Array(bitmap).buffer : null;
  const msg = { id: ++nextId, bgra, imgW, imgH, grid, icons };
  if (icons) iconsSent = true;
  // An error or an empty template set means the icons must be sent again next time.
  return ask(w, msg, bgra ? [bgra] : []).then(
    (r) => {
      if (!r?.templates) iconsSent = false;
      return r;
    },
    (e) => {
      iconsSent = false;
      throw e;
    },
  );
}

module.exports = { findIconsOffThread, stopIconWorker };
