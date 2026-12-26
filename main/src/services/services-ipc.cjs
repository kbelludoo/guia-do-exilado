'use strict';
// Services tab wiring. Nothing runs in the background: every call comes from the open tab.
// A request whisper is one player click: the game is brought to the front (as Unções do) and one chat line is sent.
// The copy button only fills the clipboard.
const { app, ipcMain, clipboard } = require('electron');
const { dlog } = require('../app/debug-log.cjs');
const { getLang } = require('../app/lang.cjs');
const shared = require('../app/shared.cjs');
const { JsonStore } = require('../host-files/store.cjs');
const overlays = require('../windowing/overlays.cjs');
const { gameWindowExists } = require('../app/win32.cjs');
const { sendWhisper } = require('../trade/trade-ipc.cjs');
const { bringGame } = require('../anoints/anoints-ipc.cjs');
const client = require('./services-client.cjs');
const servicesLogin = require('./services-login.cjs');
const m = require('./services-model.cjs');
const reminders = require('./vouch-reminders.cjs');

const LIST_TTL_MS = 60_000;
// League × kind (service, sell).
const MAX_CACHED_LISTS = 12;
// A second click on the same service within this time does not record a new request.
const RECORD_AGAIN_MS = 60 * 60 * 1000;

const listCache = new Map();
const recorded = new Map();

// Loaded on the first use.
let remind = null;
let remindStore = null;

function reminderState() {
  if (!remind) {
    remindStore = new JsonStore(app.getPath('userData'), 'vouch-reminders', (p) => dlog('serviços: problema nos lembretes', { kind: p.kind }));
    remind = reminders.load(remindStore.read(), Date.now());
  }
  return remind;
}

// change: (state, server's now) => state. Saves and tells the main window only when something moved.
function updateReminders(change) {
  const before = reminderState();
  const timed = reminders.withSkew(before, client.clockSkew());
  const next = change(timed, Date.now() + timed.skew);
  if (next === before || JSON.stringify(next) === JSON.stringify(before)) return;
  remind = next;
  remindStore.write(next);
  overlays.send(shared.mainWin, 'services:reminders-changed', reminders.forPc(next, Date.now()));
}

const loggedOut = () => ({ loggedIn: false, user: null, links: [], services: [], rep: null, verifyUrl: null });

async function listServices(league, kind, force) {
  const name = m.needLeague(league);
  const k = m.needKind(kind);
  const key = `${k}|${name}`;
  const hit = force ? null : listCache.get(key);
  if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.data;
  const reply = m.cleanServices(await client.call('GET', `/v1/services?league=${encodeURIComponent(name)}&kind=${k}`));
  const data = { ...reply, services: reply.services.filter((s) => s.kind === k) };
  listCache.delete(key);
  listCache.set(key, { at: Date.now(), data });
  while (listCache.size > MAX_CACHED_LISTS) listCache.delete(listCache.keys().next().value);
  return data;
}

// Another account may sign in next: its reminders wait for it, out of sight.
function signedOut() {
  updateReminders(reminders.signOut);
  return loggedOut();
}

async function me() {
  if (!(await client.getToken())) return signedOut();
  try {
    const reply = m.cleanMe(await client.call('GET', '/v1/me', { auth: true }));
    updateReminders((s) => reminders.signIn(s, reply.user?.id));
    return reply;
  } catch (err) {
    if (err?.code === 'login') return signedOut();
    throw err;
  }
}

function findService(id) {
  for (const { data } of listCache.values()) {
    const s = data.services.find((x) => x.id === id);
    if (s) return s;
  }
  return null;
}

// Never throws: a refused, offline or slow server must not stop the whisper.
async function recordRequest(service, qty) {
  try {
    if (!(await client.getToken())) return false;
    const last = recorded.get(service.id) || 0;
    if (Date.now() - last < RECORD_AGAIN_MS) return true;
    const body = qty ? { serviceId: service.id, qty } : { serviceId: service.id };
    const reply = await client.call('POST', '/v1/requests', { body, auth: true });
    recorded.set(service.id, Date.now());
    const [saved] = m.cleanRequests({ requests: [reply?.request] });
    updateReminders((s, now) => reminders.ask(s, saved, service.type, now));
    return true;
  } catch (err) {
    dlog('serviços: pedido não anotado', { code: err?.code || '' });
    return false;
  }
}

async function request(serviceId, mode, qty) {
  const service = findService(m.needId(serviceId));
  if (!service) throw new m.ServiceError('not_found');
  const dealQty = m.needDealQty(service, qty);
  const whisper = m.whisperFor(service, getLang(), dealQty);
  if (!whisper) throw new m.ServiceError('bad_input');
  if (mode === 'copy') {
    clipboard.writeText(whisper);
    return { sent: false, copied: true, recorded: await recordRequest(service, dealQty) };
  }
  if (gameWindowExists() === false) throw new m.ServiceError('focus');
  if (!(await bringGame())) throw new m.ServiceError('failed');
  const sent = await sendWhisper(whisper);
  if (sent === 'busy') throw new m.ServiceError('busy');
  if (sent !== 'sent') throw new m.ServiceError('failed');
  return { sent: true, copied: false, recorded: await recordRequest(service, dealQty) };
}

async function myRequests() {
  const requests = m.cleanRequests(await client.call('GET', '/v1/requests', { auth: true }));
  updateReminders((s, now) => reminders.sync(s, requests, now));
  const { skew } = reminderState();
  return requests.map((r) => ({ ...r, createdAt: r.createdAt - skew }));
}

async function vouch(requestId, stars, text) {
  const body = m.validateVouch(requestId, stars, text);
  try {
    await client.call('POST', '/v1/vouches', { body, auth: true });
  } catch (err) {
    if (reminders.FINAL_CODES.has(err?.code)) updateReminders((s) => reminders.dismiss(s, body.requestId));
    throw err;
  }
  updateReminders((s, now) => reminders.finish(s, body.requestId, '', now));
  // Out of date, not gone: the screen still shows these ads and asks for them by id.
  for (const list of listCache.values()) list.at = 0;
}

// Each answer: { ok, data } or { ok: false, code, error } with the text already in the interface language.
const call = (fn) => async (_e, ...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (err) {
    const code = err instanceof m.ServiceError ? err.code : 'server';
    if (!(err instanceof m.ServiceError)) dlog('serviços: erro', { msg: String(err?.message || err).slice(0, 120) });
    return { ok: false, code, error: m.errorText(code) };
  }
};

function registerServicesIpc() {
  servicesLogin.forgetOldLoginData();
  ipcMain.handle('services:list', call((league, kind, force) => listServices(league, kind, force === true)));
  ipcMain.handle('services:me', call(() => me()));
  ipcMain.handle('services:login', call(async () => {
    await servicesLogin.login();
    return me();
  }));
  ipcMain.handle('services:logout', call(async (anyway) => {
    await servicesLogin.logout(anyway === true);
    recorded.clear();
    // The server took this user's ads down.
    listCache.clear();
    return signedOut();
  }));
  ipcMain.handle('services:add-link', call(async (character, account, league) => {
    await client.call('POST', '/v1/links', { body: m.validateLink(character, account, league), auth: true });
    // A new league moves the character's services with it.
    listCache.clear();
    return me();
  }));
  ipcMain.handle('services:remove-link', call(async (id) => {
    await client.call('DELETE', `/v1/links/${m.needId(id)}`, { auth: true });
    listCache.clear();
    return me();
  }));
  ipcMain.handle('services:create', call(async (input) => {
    await client.call('POST', '/v1/services', { body: m.validateService(input), auth: true });
    listCache.clear();
    return me();
  }));
  ipcMain.handle('services:remove', call(async (id) => {
    await client.call('DELETE', `/v1/services/${m.needId(id)}`, { auth: true });
    listCache.clear();
    return me();
  }));
  ipcMain.handle('services:renew', call(async (id) => {
    await client.call('POST', `/v1/services/${m.needId(id)}/renew`, { auth: true });
    listCache.clear();
    return me();
  }));
  ipcMain.handle('services:request', call((serviceId, mode, qty) => request(serviceId, mode === 'copy' ? 'copy' : 'whisper', qty)));
  ipcMain.handle('services:requests', call(() => myRequests()));
  ipcMain.handle('services:vouch', call(async (requestId, stars, text) => {
    await vouch(requestId, stars, text);
    return myRequests();
  }));
  ipcMain.handle('services:reminders', () => reminders.forPc(reminderState(), Date.now()));
  ipcMain.handle('services:reminder-dismiss', (_e, id) => updateReminders((s) => reminders.dismiss(s, m.cleanId(id))));
  // From the reminder card: the rating is the only call, the history is not read again.
  ipcMain.handle('services:reminder-rate', call(async (requestId, stars, text) => {
    await vouch(requestId, stars, text);
    return true;
  }));
}

Object.assign(exports, { registerServicesIpc, isLoginContents: servicesLogin.isLoginContents });
