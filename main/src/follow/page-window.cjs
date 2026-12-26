'use strict';
// Hidden app window for the build sites that only answer a real browser (Cloudflare): mobalytics.gg and poe.ninja;
// also PoE Vault's planner, which writes the build into its own address once the page runs.
// Its own session blocks every request outside the site; a Cloudflare check shows the window so the player solves it.
const { HOSTS } = require('./import-input.cjs');
const { MAX_BYTES } = require('./import-net.cjs');
const { fail, FollowError } = require('./follow-errors.cjs');
const { tr } = require('../app/lang.cjs');

const CHALLENGE_HOST = 'challenges.cloudflare.com';
const SITES = {
  ninja: { partition: 'persist:follow-ninja', hosts: [HOSTS.ninja] },
  mobalytics: { partition: 'persist:follow-mobalytics', hosts: [HOSTS.mobalytics] },
  // The planner reads its tree and gem data from icy-veins.com (same owner).
  poevault: { partition: 'persist:follow-poevault', hosts: [HOSTS.poevault, HOSTS.poevaultData, HOSTS.poevaultStatic] },
};
const HIDDEN_TIMEOUT_MS = 30000;
const CHALLENGE_TIMEOUT_MS = 180000;
// Once the site's page is up, the build shows within a few seconds or it is not there.
const LOADED_GRACE_MS = 8000;
const POLL_MS = 500;
// The Cloudflare check is still asked once after the time ran out, so the player gets the right message.
const CHECK_MIN_MS = 500;
const WINDOW_SIZE = { width: 1000, height: 760 };
const SKIPPED_TYPES = new Set(['image', 'media', 'font']);

const CHALLENGE_JS = `(/just a moment|um momento|attention required|checking your browser/i.test(document.title) ||
  typeof window._cf_chl_opt !== 'undefined' || !!document.querySelector('#challenge-form, #challenge-running, #challenge-stage, #cf-challenge-running'))`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const configured = new Set();

function inList(hostname, hosts) {
  const h = String(hostname || '').toLowerCase();
  return hosts.some((d) => h === d || h.endsWith('.' + d));
}

function urlOk(raw, hosts) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && inList(u.hostname, hosts);
  } catch {
    return false;
  }
}

function sessionFor(siteKey) {
  const { session } = require('electron');
  const site = SITES[siteKey];
  const ses = session.fromPartition(site.partition);
  if (configured.has(siteKey)) return ses;
  configured.add(siteKey);
  const hosts = [...site.hosts, CHALLENGE_HOST];
  ses.webRequest.onBeforeRequest((details, cb) => {
    if (/^(?:data|blob|about|devtools):/.test(details.url)) return cb({});
    let host = '';
    try {
      host = new URL(details.url).hostname;
    } catch {
      return cb({ cancel: true });
    }
    // Ads and trackers never load; pictures only for the Cloudflare check.
    const allowed =
      urlOk(details.url, hosts) &&
      (!SKIPPED_TYPES.has(details.resourceType) || host === CHALLENGE_HOST);
    cb({ cancel: !allowed });
  });
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  return ses;
}

// The app-wide navigation guard skips these windows: they have their own (site + Cloudflare check).
const pageContents = new WeakSet();
const isPageContents = (wc) => pageContents.has(wc);

function openWindow(siteKey) {
  const { BrowserWindow } = require('electron');
  const site = SITES[siteKey];
  const win = new BrowserWindow({
    show: false,
    ...WINDOW_SIZE,
    autoHideMenuBar: true,
    title: tr('Verificação do site', 'Site check'),
    webPreferences: {
      session: sessionFor(siteKey),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  pageContents.add(wc);
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e, url) => {
    if (!urlOk(url, [...site.hosts, CHALLENGE_HOST])) e.preventDefault();
  });
  const state = {
    win,
    closedByUser: false,
    failed: false,
    shown: false,
    loaded: false,
    loadedAt: 0,
    done: false,
  };
  win.on('closed', () => {
    if (!state.done) state.closedByUser = true;
  });
  wc.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    // -3 = aborted: a redirect or the Cloudflare check reloading the page.
    if (isMainFrame && code !== -3) state.failed = true;
  });
  return state;
}

function closeWindow(state) {
  state.done = true;
  if (state.win.isDestroyed()) return;
  try {
    if (state.win.webContents.debugger.isAttached()) state.win.webContents.debugger.detach();
  } catch {
    /* the window goes away next anyway */
  }
  state.win.destroy();
}

// Electron errors (window gone while the app quits, a failed load) reach the player as a network failure.
async function inWindow(siteKey, work) {
  const state = openWindow(siteKey);
  try {
    return await work(state);
  } catch (err) {
    if (err instanceof FollowError) throw err;
    return fail('network');
  } finally {
    closeWindow(state);
  }
}

async function exec(state, js) {
  if (state.win.isDestroyed()) return null;
  try {
    return await state.win.webContents.executeJavaScript(js, true);
  } catch {
    return null;
  }
}

// A site that never answers keeps a script waiting forever: after `ms` it counts as no answer yet.
function within(promise, ms) {
  let timer = null;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, Math.max(0, ms), null)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Repeats step() until it returns a value; the window appears while Cloudflare asks for a check (silent: gives up instead).
async function until(state, step, silent = false) {
  let deadline = Date.now() + HIDDEN_TIMEOUT_MS;
  // One answer may take all of it, past the shorter wait for a page that is already up.
  let longest = deadline;
  for (;;) {
    if (state.closedByUser) fail('cancelled');
    if (state.failed) fail('network');
    const value = await within(step(), longest - Date.now());
    if (value != null) return value;
    if (state.loaded && !state.shown) {
      state.loadedAt ||= Date.now();
      deadline = Math.min(deadline, state.loadedAt + LOADED_GRACE_MS);
    }
    if (!state.shown && (await within(exec(state, CHALLENGE_JS), Math.max(CHECK_MIN_MS, deadline - Date.now()))) === true) {
      if (silent) fail('blocked');
      state.shown = true;
      longest = deadline = Date.now() + CHALLENGE_TIMEOUT_MS;
      state.win.center();
      state.win.show();
      state.win.focus();
    }
    if (Date.now() > deadline)
      fail(state.shown ? 'blocked' : state.loaded ? 'not-found' : 'network');
    await sleep(POLL_MS);
  }
}

// Same-origin GET from inside the site's page → { status, body }.
async function pageFetch(siteKey, pageUrl, path, { silent = false } = {}) {
  if (!urlOk(pageUrl, SITES[siteKey].hosts) || !String(path).startsWith('/')) fail('unsupported');
  return inWindow(siteKey, async (state) => {
    state.win.loadURL(pageUrl).catch(() => {});
    const js = `(async () => {
      if (${CHALLENGE_JS} || document.readyState === 'loading' || location.origin !== ${JSON.stringify(new URL(pageUrl).origin)}) return null;
      const r = await fetch(${JSON.stringify(path)}, { credentials: 'same-origin', headers: { accept: 'application/json, text/plain, */*' } });
      const body = await r.text();
      return { status: r.status, body: body.length > ${MAX_BYTES} ? '' : body, tooBig: body.length > ${MAX_BYTES} };
    })()`;
    const res = await until(state, () => exec(state, js), silent);
    // Checked here too: the page's own code could answer anything.
    const body = String(res.body || '');
    if (res.tooBig || body.length > MAX_BYTES) fail('invalid');
    return { status: Number(res.status) || 0, body };
  });
}

function attachCapture(state, siteKey, capture, bodies) {
  const dbg = state.win.webContents.debugger;
  const wanted = new Set();
  try {
    dbg.attach('1.3');
  } catch {
    return;
  }
  dbg.on('message', async (_e, method, params) => {
    if (
      method === 'Network.requestWillBeSent' &&
      urlOk(params.request?.url, SITES[siteKey].hosts) &&
      capture(params.request.url)
    )
      wanted.add(params.requestId);
    if (method !== 'Network.loadingFinished' || !wanted.has(params.requestId)) return;
    wanted.delete(params.requestId);
    try {
      const r = await dbg.sendCommand('Network.getResponseBody', { requestId: params.requestId });
      const text = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
      if (text.length <= MAX_BYTES) bodies.push(text);
    } catch {
      /* the response is gone when the page moves on; the next one is read */
    }
  });
  dbg.sendCommand('Network.enable').catch(() => {});
}

function pickFrom(texts, pick) {
  for (const text of texts) {
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      continue;
    }
    const found = pick(json);
    if (found) return found;
  }
  return null;
}

// Loads the page and returns pick(json) from the page state (stateJs) or from a captured API reply (capture(url)).
async function pageCapture(siteKey, pageUrl, { stateJs, pick, capture, silent = false }) {
  if (!urlOk(pageUrl, SITES[siteKey].hosts)) fail('unsupported');
  return inWindow(siteKey, async (state) => {
    const bodies = [];
    // The debugger hangs when attached during the first navigation: attach on a blank page.
    await state.win.loadURL('about:blank');
    if (capture) attachCapture(state, siteKey, capture, bodies);
    state.win.loadURL(pageUrl).catch(() => {});
    return until(state, async () => {
      const fromApi = pickFrom(bodies.splice(0), pick);
      if (fromApi) return fromApi;
      const pageState = stateJs ? await exec(state, stateJs) : null;
      if (typeof pageState !== 'string' || !pageState || pageState.length > MAX_BYTES) return null;
      // The page is there: running out of time now means the build is missing or private.
      state.loaded = true;
      return pickFrom([pageState], pick);
    }, silent);
  });
}

Object.assign(exports, { pageFetch, pageCapture, isPageContents, until });
