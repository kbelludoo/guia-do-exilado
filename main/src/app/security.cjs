'use strict';
// Pure security rules (no Electron here, so the tests run them in plain Node).
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { cleanWhiteboard } = require('../whiteboard/whiteboard-data.cjs');

// --- navigation ---------------------------------------------------------------------------------

// Development: the Angular dev server, splash (data:) and the built files.
const DEV_NAV = /^(gde:\/\/|file:\/\/|data:|https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/)/i;

// Installed app: only gde:// and the built renderer folder; a local web server never gets the preload bridge.
function isAllowedNavigation(url, { packaged, rendererDir }) {
  if (!packaged) return DEV_NAV.test(String(url));
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return false;
  }
  if (u.protocol === 'gde:') return true;
  if (u.protocol !== 'file:' || !rendererDir) return false;
  let file;
  try {
    file = path.normalize(fileURLToPath(u));
  } catch {
    return false;
  }
  const root = path.normalize(rendererDir);
  return file === root || file.toLowerCase().startsWith((root + path.sep).toLowerCase());
}

// Test switches that loosen checks or fake data; a release build ignores them.
const TEST_ENV = ['GDE_SNAPSHOT_DIR', 'GDE_FAKE_ELEVATED', 'GDE_FAKE_LIVE', 'GDE_FAKE_VERSION', 'GDE_USER_DATA'];

function stripTestEnv(env) {
  // Windows env names are case-insensitive: gde_snapshot_dir still reads as GDE_SNAPSHOT_DIR.
  for (const name of Object.keys(env)) {
    const up = name.toUpperCase();
    if (TEST_ENV.includes(up) || up.startsWith('GDE_SNAPSHOT_')) delete env[name];
  }
  return env;
}

// --- IPC senders ---------------------------------------------------------------------------------

// Channels only the main window uses: sign-in to the trade site, folder pickers and the ones that type into the game.
const MAIN_WINDOW_ONLY = new Set([
  'trade:auth-login', 'trade:auth-logout', 'pob:pick-folder', 'pob:pick-xml', 'shell:openExports', 'sessions:reveal',
  'lootfilter:apply', 'lootfilter:fetch-update', 'anoints:search',
  'services:login', 'services:logout', 'services:request', 'services:reminder-dismiss', 'services:reminder-rate', 'update:install',
]);

// IPC only from the top frame of an app page (same rule as navigation); a few channels only from the main window.
function isTrustedSender({ channel, frameUrl, isTopFrame, isMainWindow }, rules) {
  if (!isTopFrame || !frameUrl) return false;
  if (!isAllowedNavigation(frameUrl, rules)) return false;
  if (MAIN_WINDOW_ONLY.has(channel) && !isMainWindow) return false;
  return true;
}

// --- config written by the page ------------------------------------------------------------------

const MAX_CONFIG_BYTES = 2 * 1024 * 1024;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// Same names poe-paths.cjs looks for.
const LOG_FILE = /(^|[\\/])(latest|kakao)?client\.txt$/i;
const OBS_KEY = /^[A-Za-z0-9_-]{16,128}$/;
// A network path (\\server\share) makes Windows send the player's login hash to that server.
const isNetworkPath = (p) => /^[\\/]{2}/.test(p);

// Any window whose title contains this counts as the game (hotkeys type into it): too short matches everything.
const GAME_TITLE_MIN = 4;
const GAME_TITLE_MAX = 100;
function isValidGameTitle(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  return t.length >= GAME_TITLE_MIN && t.length <= GAME_TITLE_MAX && !/[\u0000-\u001f\u007f-\u009f]/.test(t);
}

// Fields the main process acts on: a bad one falls back to the previous value; null refuses the whole config.
function sanitizeConfig(next, prev) {
  if (!isObj(next)) return null;
  let size = 0;
  try {
    size = JSON.stringify(next).length;
  } catch {
    return null;
  }
  if (size > MAX_CONFIG_BYTES) return null;
  return cleanFields({ ...next }, isObj(prev) ? prev : {});
}

// config.json from disk gets the same field rules; a file that is not an object starts empty.
function sanitizeStoredConfig(raw) {
  return isObj(raw) ? cleanFields({ ...raw }, {}) : {};
}

// Trade request replies are typed into the game chat: one plain short line.
const TREQ_TEXT_MAX = 120;
const TREQ_FLAGS = ['card', 'notify', 'sound'];
const TREQ_TEXTS = ['waitText', 'thanksText'];
function cleanTradeRequests(v, prev) {
  const p = isObj(prev) ? prev : {};
  const flags = Object.fromEntries(TREQ_FLAGS.map((k) => [k, typeof v?.[k] === 'boolean' ? v[k] : typeof p[k] === 'boolean' ? p[k] : true]));
  const texts = Object.fromEntries(TREQ_TEXTS.map((k) => [k, typeof v?.[k] === 'string' ? v[k].replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, TREQ_TEXT_MAX) : '']));
  return { ...(isObj(v) ? v : {}), ...flags, ...texts };
}

function cleanFields(out, before) {
  // Log file: only a Client.txt (the picker and the auto-detection only find those).
  if (out.log !== undefined) {
    if (!isObj(out.log)) out.log = before.log;
    else {
      const file = out.log.file;
      if (file !== null && file !== undefined && file !== '' && (typeof file !== 'string' || file.length > 1024 || isNetworkPath(file) || !LOG_FILE.test(file))) {
        out.log = { ...out.log, file: before.log?.file ?? null };
      }
    }
  }

  // OBS only with enabled === true and a strong key (obs-mirror reads `enabled` as truthy).
  if (isObj(out.obs) && out.obs.enabled && !(out.obs.enabled === true && typeof out.obs.key === 'string' && OBS_KEY.test(out.obs.key))) {
    out.obs = { ...out.obs, enabled: false };
  }

  // The PoB folder is a plain path (whether it may run is decided by PobTrust).
  if (isObj(out.pob) && out.pob.pobPath !== undefined && (typeof out.pob.pobPath !== 'string' || out.pob.pobPath.length > 1024 || isNetworkPath(out.pob.pobPath))) {
    out.pob = { ...out.pob, pobPath: before.pob?.pobPath ?? '' };
  }
  // Build files are read by the main process: same rule as the PoB folder, and only .xml.
  if (isObj(out.pob) && Array.isArray(out.pob.profiles)) {
    const badXml = (x) => x !== undefined && x !== null && x !== '' && (typeof x !== 'string' || x.length > 1024 || isNetworkPath(x) || !/\.xml$/i.test(x));
    const prevById = new Map((Array.isArray(before.pob?.profiles) ? before.pob.profiles : []).filter(isObj).map((p) => [p.id, p]));
    const keep = (p) => {
      if (!isObj(p)) return [];
      if (!badXml(p.xmlPath)) return [p];
      const old = prevById.get(p.id);
      return old && !badXml(old.xmlPath) ? [{ ...p, xmlPath: old.xmlPath }] : [];
    };
    out.pob = { ...out.pob, profiles: out.pob.profiles.flatMap(keep) };
  }

  // --- slot: whiteboard --- (palette colour, width and toolbar place only)
  if (out.whiteboard !== undefined) out.whiteboard = cleanWhiteboard(out.whiteboard);

  // --- slot: display --- (ultrawide mode moves where the overlays open)
  if (out.display !== undefined) {
    const mode = isObj(out.display) ? out.display.ultrawide : undefined;
    const ok = mode === 'auto' || mode === 'always' || mode === 'never';
    out.display = { ...(isObj(out.display) ? out.display : {}), ultrawide: ok ? mode : 'auto' };
  }

  // --- slot: tradeRequests --- (bad flag keeps the previous one; replies lose control characters)
  if (out.tradeRequests !== undefined) out.tradeRequests = cleanTradeRequests(out.tradeRequests, before.tradeRequests);

  // Empty means automatic detection.
  if (isObj(out.window) && out.window.gameTitle !== undefined && out.window.gameTitle !== '' && !isValidGameTitle(out.window.gameTitle)) {
    const old = before.window?.gameTitle;
    out.window = { ...out.window, gameTitle: isValidGameTitle(old) ? old : '' };
  }
  return out;
}

// --- secrets in logs ----------------------------------------------------------------------------

const SECRET_COOKIES = 'POESESSID|cf_clearance|__cf_bm|_cfuvid|PHPSESSID';
const REDACTIONS = [
  // name=value inside a Cookie/Set-Cookie header or any string.
  [new RegExp(`\\b(${SECRET_COOKIES})(\\s*[=:]\\s*)(\\\\?["']?)[^;,\\s"'\\\\]+`, 'gi'), '$1$2$3[redacted]'],
  // JSON keys holding a cookie or token: "POESESSID":"...", "hideout_token":"...", "token":"...".
  [new RegExp(`(\\\\?"(?:${SECRET_COOKIES}|[a-z_]*token|cookie|authorization)\\\\?"\\s*:\\s*\\\\?")[^"\\\\]*`, 'gi'), '$1[redacted]'],
  // Raw headers.
  [/\b((?:set-)?cookie|authorization)(\s*:\s*)[^\r\n"]+/gi, '$1$2[redacted]'],
  // Signed one-shot tokens in trade URLs (live fetch batches, hideout travel).
  [/(\/api\/trade2?\/(?:fetch|whisper)\/)[A-Za-z0-9._~+/=-]{40,}/gi, '$1[redacted]'],
];

// Players send the log for support: it must never carry the session.
function redactSecrets(line) {
  let out = String(line);
  for (const [re, to] of REDACTIONS) out = out.replace(re, to);
  return out;
}

// --- live search socket -------------------------------------------------------------------------

const { LIVE_ORIGIN, LIVE_PATH } = require('../trade/trade-site.cjs');
// Only what the site needs on the socket: the session and Cloudflare's cookies.
const isLiveCookie = (name) => name === 'POESESSID' || /^(cf_|__cf|_cf)/i.test(name);

function assertLiveSocketUrl(url) {
  let u;
  try {
    u = new URL(String(url));
  } catch {
    throw new Error('live socket: invalid URL');
  }
  if (u.origin !== LIVE_ORIGIN || !u.pathname.startsWith(LIVE_PATH)) throw new Error('live socket: unexpected address');
  return u.toString();
}

function liveCookieHeader(cookies, now = Date.now()) {
  return (cookies || [])
    .filter((c) => c && isLiveCookie(String(c.name)) && !(c.expirationDate && c.expirationDate * 1000 <= now))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

// --- links opened in the browser ----------------------------------------------------------------

/** Normalized https address, or '' (other schemes and addresses with a user or password are refused). */
function externalHttpsUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  let u;
  try {
    u = new URL(raw);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return '';
  return u.href;
}

function openExternalHttps(raw) {
  const href = externalHttpsUrl(raw);
  if (href) void require('electron').shell.openExternal(href);
  return Boolean(href);
}

module.exports = {
  isNetworkPath,
  externalHttpsUrl,
  openExternalHttps,
  isAllowedNavigation,
  isTrustedSender,
  sanitizeConfig,
  sanitizeStoredConfig,
  isValidGameTitle,
  stripTestEnv,
  redactSecrets,
  assertLiveSocketUrl,
  liveCookieHeader,
};
