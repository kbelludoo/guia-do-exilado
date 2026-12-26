// Usage: node --no-warnings scripts/test-config.mjs
// Config on disk (JsonStore), defaults and migrations (ConfigService.load) and the main-side config:set handler.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { collector, installTsHarness, requireMain } from './fixtures/test-harness.mjs';

const { ok, same, fail, throwsNot, done } = collector('config');
const require = createRequire(import.meta.url);

// ---------- JsonStore (main/src/host-files/store.cjs) ----------
const { JsonStore } = require('../main/src/host-files/store.cjs');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-config-'));
const newStore = (name = 'config') => {
  const problems = [];
  const dir = fs.mkdtempSync(path.join(tmpRoot, 's-'));
  return { store: new JsonStore(dir, name, (p) => problems.push(p)), problems, dir };
};

{
  const nested = path.join(tmpRoot, 'a', 'b', 'c');
  new JsonStore(nested, 'config');
  ok(fs.existsSync(nested), 'store: cria a pasta (com subpastas) na primeira vez');
}
{
  const { store, problems } = newStore();
  same(store.read(), null, 'store: primeira vez (sem arquivo) = null');
  same(problems, [], 'store: primeira vez não é problema');
}
{
  const { store, problems, dir } = newStore();
  const data = { a: 1, nested: { list: [1, 'dois', null], txt: 'ção "aspas" \\ \n' } };
  ok(store.write(data) === true, 'store: write devolve true');
  same(store.read(), data, 'store: ida e volta');
  ok(!fs.existsSync(store.file + '.tmp'), 'store: não sobra .tmp');
  ok(!fs.existsSync(store.backup), 'store: primeira gravação não cria backup');
  store.write({ a: 2 });
  same(JSON.parse(fs.readFileSync(store.backup, 'utf8')), data, 'store: backup guarda a versão anterior');
  same(store.read(), { a: 2 }, 'store: lê a versão nova');
  same(problems, [], 'store: sem problema nas gravações');
  ok(fs.readdirSync(dir).length === 2, 'store: só o arquivo e o backup na pasta');
}
{
  // Truncated file (power cut while writing by hand) with a good backup.
  const { store, problems, dir } = newStore();
  store.write({ v: 1 });
  store.write({ v: 2 });
  fs.writeFileSync(store.file, '{"v": 3, "hud": {"ena');
  same(store.read(), { v: 1 }, 'store: JSON quebrado volta para o backup');
  same(problems.map((p) => [p.kind, p.restored]), [['corrupt', true]], 'store: avisa corrompido e recuperado');
  const aside = fs.readdirSync(dir).filter((f) => /^config\.corrupt-\d+\.json$/.test(f));
  ok(aside.length === 1, 'store: guarda o arquivo danificado ao lado');
  ok(aside.length === 1 && fs.readFileSync(path.join(dir, aside[0]), 'utf8') === '{"v": 3, "hud": {"ena', 'store: o arquivo guardado tem o texto danificado');
  ok(!fs.existsSync(store.file), 'store: o danificado sai do lugar (a próxima gravação recria)');
  ok(store.write({ v: 4 }) && store.read().v === 4, 'store: grava de novo depois do problema');
}
for (const [label, text] of [
  ['vazio (0 bytes)', ''],
  ['só espaços', '   \n'],
  ['lixo binário', '\u0000\u0001\u0002PK'],
  ['vírgula sobrando', '{"a": 1,}'],
  ['aspas simples', "{'a': 1}"],
  ['comentário', '// meu config\n{"a": 1}'],
  ['NaN', '{"a": NaN}'],
]) {
  const { store, problems } = newStore();
  fs.writeFileSync(store.file, text);
  const got = store.read();
  same(got, null, `store: ${label} sem backup = null (padrão)`);
  same(problems.map((p) => [p.kind, p.restored]), [['corrupt', false]], `store: ${label} avisa corrompido sem cópia`);
}
{
  const { store, problems } = newStore();
  fs.writeFileSync(store.file, '{bad');
  fs.writeFileSync(store.backup, '{also bad');
  same(store.read(), null, 'store: arquivo e backup corrompidos = null');
  same(problems[0]?.restored, false, 'store: avisa que não recuperou');
}
{
  // Notepad's "UTF-8 with BOM" adds \uFEFF; the JSON itself is fine.
  const { store, problems } = newStore();
  fs.writeFileSync(store.file, '\uFEFF{"ui": {"lang": "en"}}');
  // Regression: JsonStore.read used to hand the BOM to JSON.parse, so a config saved by Notepad was treated as damaged.
  same(store.read(), { ui: { lang: 'en' } }, 'store: config editado no Bloco de Notas com BOM é lido');
  same(problems, [], 'store: BOM não é arquivo danificado');
}
{
  // A JSON value that is not an object: the store returns it as is (the callers must check).
  for (const text of ['42', '"texto"', 'true', '[]', 'null']) {
    const { store } = newStore();
    fs.writeFileSync(store.file, text);
    same(store.read(), JSON.parse(text), `store: JSON válido não-objeto (${text}) volta como está`);
  }
}
// Regression: a config holding null or [] opened the app from zero with a good copy beside it.
for (const text of ['42', '"texto"', 'true', '[]', 'null']) {
  const { dir } = newStore();
  const problems = [];
  const store = new JsonStore(dir, 'config', (p) => problems.push(p), { objectOnly: true });
  store.write({ v: 1 });
  store.write({ v: 2 });
  fs.writeFileSync(store.file, text);
  same(store.read(), { v: 1 }, `store da config: ${text} volta para a cópia`);
  same(problems.map((p) => [p.kind, p.restored]), [['corrupt', true]], `store da config: ${text} avisa`);
  const aside = fs.readdirSync(dir).filter((f) => /^config\.corrupt-/.test(f));
  same(aside.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')), [text], `store da config: ${text} fica guardado`);
}
{
  // Regression: saving the same content again replaced the copy with the current file.
  const { store } = newStore();
  store.write({ v: 1 });
  store.write({ v: 2 });
  ok(store.write({ v: 2 }) === true, 'store: gravar igual devolve true');
  same(JSON.parse(fs.readFileSync(store.backup, 'utf8')), { v: 1 }, 'store: gravar igual não troca a cópia');
  store.write({ v: 3 });
  same(JSON.parse(fs.readFileSync(store.backup, 'utf8')), { v: 2 }, 'store: mudança de verdade troca a cópia');
}
{
  const { store, problems } = newStore();
  store.write({ ok: 1 });
  const circular = { a: 1 };
  circular.self = circular;
  ok(store.write(circular) === false, 'store: objeto circular = false');
  ok(store.write({ big: 10n }) === false, 'store: BigInt = false');
  same(problems.map((p) => p.kind), ['write', 'write'], 'store: avisa falha ao gravar');
  same(store.read(), { ok: 1 }, 'store: falha ao gravar não estraga o arquivo');
}
{
  // The config path is a folder (EISDIR): no crash, falls back to the backup.
  const { store, problems } = newStore();
  fs.writeFileSync(store.backup, '{"from":"backup"}');
  fs.mkdirSync(store.file);
  const got = await throwsNot(() => store.read(), 'store: arquivo virou pasta');
  same(got, { from: 'backup' }, 'store: arquivo ilegível usa o backup');
  ok(problems.length === 1, 'store: arquivo ilegível avisa');
  ok(store.write({ x: 1 }) === false, 'store: não grava por cima de uma pasta');
}

{
  // An antivirus holding the file for a moment: the save waits instead of warning that the progress may be lost.
  const { store, problems } = newStore();
  store.write({ v: 1 });
  const rename = fs.renameSync;
  let left = 2;
  fs.renameSync = (...args) => {
    if (left-- > 0) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    return rename(...args);
  };
  ok(store.write({ v: 2 }) === true, 'store: arquivo preso por um instante grava mesmo assim');
  fs.renameSync = rename;
  same([store.read(), problems], [{ v: 2 }, []], 'store: sem aviso de erro');
}

// ---------- JsonStore.save: the campaign progress, written without holding the main thread ----------
{
  const { store, problems, dir } = newStore('state');
  const sync = ['writeFileSync', 'renameSync', 'copyFileSync', 'readFileSync', 'existsSync'];
  const real = sync.map((k) => fs[k]);
  let used = 0;
  sync.forEach((k, i) => (fs[k] = (...args) => (used++, real[i](...args))));
  const first = store.save({ v: 1 });
  same(store.read(), { v: 1 }, 'save: quem lê antes do fim recebe o dado novo');
  void store.save({ v: 2 });
  const last = store.save({ v: 3 });
  same([await first, await last], [true, true], 'save: devolve true');
  same([await store.save({ v: 3 }), await store.save({ v: 4 })], [true, true], 'save: gravar igual devolve true');
  sync.forEach((k, i) => (fs[k] = real[i]));
  same(used, 0, 'save: nenhuma chamada que segura o app');
  same(JSON.parse(fs.readFileSync(store.file, 'utf8')), { v: 4 }, 'save: o último dado fica no arquivo');
  same(JSON.parse(fs.readFileSync(store.backup, 'utf8')), { v: 3 }, 'save: a cópia guarda a versão anterior (a do meio nem foi gravada)');
  same(fs.readdirSync(dir).sort(), ['state.bak.json', 'state.json'], 'save: não sobra arquivo temporário');
  same(problems, [], 'save: sem problema');
}
{
  // Closing the app in the middle of a save: the newest data reaches the disk and the older one never comes back.
  const { store } = newStore('state');
  await store.save({ v: 1 });
  const slow = store.save({ v: 2 });
  void store.save({ v: 3 });
  store.flush();
  same(JSON.parse(fs.readFileSync(store.file, 'utf8')), { v: 3 }, 'flush: o dado mais novo já está no disco');
  await slow;
  await new Promise((r) => setTimeout(r, 50));
  same(store.read(), { v: 3 }, 'flush: a gravação antiga não volta por cima');
  store.write({ v: 4 });
  store.flush();
  same(store.read(), { v: 4 }, 'flush: sem nada pendente não muda nada');
  // The rename of the older save was already with the system, and only happens after the newer write.
  const rename = fs.promises.rename;
  let queued;
  const waiting = new Promise((r) => (queued = r));
  let go;
  fs.promises.rename = (...args) => new Promise((r) => ((go = () => r(rename(...args))), queued()));
  const late = store.save({ v: 5 });
  await waiting;
  store.write({ v: 6 });
  // Straight over the file, a power cut in the middle would leave half of it.
  const writeSync = fs.writeFileSync;
  const direct = [];
  fs.writeFileSync = (file, ...rest) => (direct.push(file === store.file), writeSync(file, ...rest));
  go();
  await late;
  fs.writeFileSync = writeSync;
  same(direct.includes(true), false, 'save: o dado mais novo volta por um arquivo temporário');
  // Closing the app right when the rename is done: what it wrote is the newest and stays.
  fs.promises.rename = async (...args) => {
    await rename(...args);
    store.flush();
  };
  await store.save({ v: 7 });
  same(JSON.parse(fs.readFileSync(store.file, 'utf8')), { v: 7 }, 'flush: logo depois da gravação não traz a versão anterior de volta');
  store.write({ v: 6 });
  fs.promises.rename = rename;
  same(JSON.parse(fs.readFileSync(store.file, 'utf8')), { v: 6 }, 'write: uma gravação antiga que termina depois não fica por cima');
}
{
  const { store, problems } = newStore('state');
  const rename = fs.promises.rename;
  fs.promises.rename = async () => {
    throw Object.assign(new Error('cheio'), { code: 'ENOSPC' });
  };
  same(await store.save({ v: 1 }), false, 'save: falha devolve false');
  fs.promises.rename = rename;
  same(problems.map((p) => [p.kind, p.error]), [['write', 'ENOSPC']], 'save: falha avisa');
  ok((await store.save({ v: 1 })) === true, 'save: a próxima grava de novo');
  // The older save lands after write() and the newer data cannot go back: the next save must not think it is there.
  const lateStore = newStore('state').store;
  let release;
  const reached = new Promise((r) => {
    fs.promises.rename = (...args) => new Promise((done) => ((release = () => done(rename(...args))), r()));
  });
  const old = lateStore.save({ v: 1 });
  await reached;
  lateStore.write({ v: 2 });
  const renameSync = fs.renameSync;
  const writeFileSync = fs.writeFileSync;
  fs.renameSync = fs.writeFileSync = () => {
    throw Object.assign(new Error('cheio'), { code: 'ENOSPC' });
  };
  release();
  same(await old, false, 'save: não conseguiu devolver o dado mais novo');
  [fs.renameSync, fs.writeFileSync, fs.promises.rename] = [renameSync, writeFileSync, rename];
  await lateStore.save({ v: 2 });
  same(JSON.parse(fs.readFileSync(lateStore.file, 'utf8')), { v: 2 }, 'save: depois dessa falha a próxima grava mesmo');
  const circular = {};
  circular.self = circular;
  same([await store.save(circular), store.read()], [false, { v: 1 }], 'save: dado que não vira texto não estraga o arquivo');
}

// ---------- Broken items (main/src/host-files/config-items.cjs) ----------
const { openConfig } = require('../main/src/host-files/config-items.cjs');
const good = { id: 'u1', name: 'Minha', category: 'Vendedor', variants: ['"x"'] };
{
  const { store, dir, problems } = newStore();
  const macro = { id: 'm1', label: 'Oi', command: '/oi' };
  const sel = { classes: ['bow'], options: [], modMode: 'any', moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0 };
  const damaged = {
    version: 6,
    regex: { seeded: true, saved: [null, good, { id: 'a', name: 'sem lista' }, 'texto', { ...good, id: 'u2', variants: ['"y"', 5], sel: 'x' }, { ...good, id: 'u3', sel }] },
    macros: { items: [null, macro, { id: 'm2' }] },
    mapInfo: { farmProfiles: { a: null, b: { interest: {}, mins: {} } }, profiles: { c: 3 } },
  };
  const text = JSON.stringify(damaged);
  fs.writeFileSync(store.file, text);
  const cfg = openConfig(store);
  same(cfg.regex.saved, [good, { ...good, id: 'u2', variants: ['"y"'] }, { ...good, id: 'u3', sel }], 'item estragado: buscas boas ficam');
  same(cfg.macros.items, [macro], 'item estragado: macro boa fica');
  same([cfg.mapInfo.farmProfiles, cfg.mapInfo.profiles], [{ b: { interest: {}, mins: {} } }, {}], 'item estragado: perfis bons ficam');
  const kept = () => fs.readdirSync(dir).filter((f) => /^config\.corrupt-/.test(f));
  same(kept().map((f) => fs.readFileSync(path.join(dir, f), 'utf8')), [text], 'item estragado: o arquivo original fica guardado');
  same(openConfig(store), cfg, 'item estragado: abrir de novo dá o mesmo');
  same(kept().length, 1, 'item estragado: guarda uma cópia só');
  same(problems.map((p) => p.kind), ['items'], 'item estragado: avisa uma vez');
}
{
  const { store, problems } = newStore();
  fs.writeFileSync(store.file, JSON.stringify({ version: 22, regex: { saved: [{ name: 'Minha', variants: ['"x"'] }] } }));
  same(openConfig(store).regex.saved.length, 1, 'item incompleto: completado');
  same(problems, [], 'item incompleto: nada se perdeu, não avisa');
  const locked = { ...store, read: () => ({ regex: { saved: [null, good] } }), keepCopy: () => false, write: () => ok(false, 'sem cópia do original: não grava por cima') };
  same(openConfig(locked).regex.saved, [good], 'sem cópia: abre com o que está bom');
  same(problems.map((p) => p.kind), ['write'], 'sem cópia: não diz que guardou');
}
{
  const { store, dir } = newStore();
  const fine = { version: 22, regex: { seeded: true, saved: [good] }, macros: { items: [] }, mapInfo: { profiles: {} } };
  store.write(fine);
  same(openConfig(store), fine, 'config boa: igual');
  same(fs.readdirSync(dir), ['config.json'], 'config boa: nenhum arquivo a mais');
}

// ---------- ConfigService (renderer/src/web/background/config.service.ts) ----------
const bridgeState = { stored: null, sets: [], listeners: [] };
const fakeBridge = {
  config: {
    get: async () => structuredClone(bridgeState.stored),
    set: async (c, base) => {
      bridgeState.base = base;
      bridgeState.sets.push(structuredClone(c));
      return true;
    },
    onChanged: (cb) => bridgeState.listeners.push(cb),
  },
};
installTsHarness({ virtual: { './bridge': { bridge: fakeBridge } }, only: { './bridge': ['background/config.service.ts'] } });
const { ConfigService } = await import('../renderer/src/web/background/config.service.ts');
const { osLang } = await import('../renderer/src/web/background/default-names.ts');

const DEFAULTS = new ConfigService().config();
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const typeOf = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

async function load(stored) {
  bridgeState.stored = stored;
  bridgeState.sets = [];
  bridgeState.listeners = [];
  const svc = new ConfigService();
  let error = null;
  try {
    await svc.load();
  } catch (err) {
    error = err;
  }
  return { svc, cfg: svc.config(), sets: bridgeState.sets, error };
}

// Every section of the defaults keeps its type and every hotkey exists.
function wellFormed(cfg, label) {
  if (!isObj(cfg)) return fail(`${label}: config não é objeto (${typeOf(cfg)})`);
  for (const [k, v] of Object.entries(DEFAULTS)) {
    ok(typeOf(cfg[k]) === typeOf(v), `${label}: seção ${k} é ${typeOf(cfg[k])}, esperado ${typeOf(v)}`);
  }
  for (const k of Object.keys(DEFAULTS.hotkeys)) ok(typeof cfg.hotkeys?.[k] === 'string', `${label}: atalho ${k} existe`);
  ok(Array.isArray(cfg.regex?.saved), `${label}: regex.saved é lista`);
  ok(Array.isArray(cfg.macros?.items), `${label}: macros.items é lista`);
  ok(cfg.version === DEFAULTS.version, `${label}: versão final ${cfg.version}`);
}

same(Object.keys(DEFAULTS.hotkeys).length > 20, true, 'defaults: lista de atalhos carregada');
ok(DEFAULTS.hotkeys.omnikey === 'Capslock', 'defaults: omnikey no Caps Lock');

// Same key twice inside the global group would make one of them never work.
const globalDupes = (hk) => {
  const seen = new Map();
  const dup = [];
  for (const [k, v] of Object.entries(hk)) {
    if (!v || /^(tree[A-Z]|gemSet)/.test(k)) continue;
    const key = String(v).toLowerCase();
    if (seen.has(key)) dup.push(`${seen.get(key)}=${k}=${v}`);
    else seen.set(key, k);
  }
  return dup;
};
same(globalDupes(DEFAULTS.hotkeys), [], 'defaults: atalhos globais sem repetição');

for (const [label, stored] of [
  ['null (primeira vez)', null],
  ['undefined', undefined],
  ['{} (arquivo vazio)', {}],
]) {
  const { cfg, sets, error } = await load(stored);
  ok(!error, `${label}: load não quebra (${error?.message})`);
  wellFormed(cfg, label);
  same(cfg.ui.lang, osLang(), `${label}: idioma segue o Windows`);
  same(cfg.hotkeys, DEFAULTS.hotkeys, `${label}: atalhos padrão`);
  same(cfg.regex.saved.map((s) => s.id), ['seed-ms', 'seed-res', 'seed-life', 'seed-lvl'], `${label}: buscas de exemplo criadas`);
  ok(cfg.regex.seeded === true, `${label}: seeded marcado`);
  same(sets.at(-1), cfg, `${label}: a última gravação é a config final`);
}

// Loading the saved result again changes nothing and writes nothing.
{
  const first = await load(null);
  const again = await load(first.cfg);
  same(again.cfg, first.cfg, 'estável: carregar de novo dá a mesma config');
  same(again.sets.length, 0, 'estável: carregar de novo não grava');
  const twice = await load(again.cfg);
  same(twice.cfg.regex.saved.length, first.cfg.regex.saved.length, 'estável: não duplica as buscas de exemplo');
}

// Regression: the HUD converted the same old config at the same time and could overwrite the main window's result.
for (let v = 1; v <= DEFAULTS.version; v++) {
  const { cfg, sets } = await load({ version: v, ui: { lang: 'pt-BR', appScale: 1.25 }, regex: { seeded: true, saved: [] } });
  ok(sets.length <= 1, `v${v}: grava uma vez só, já convertida (${sets.length})`);
  same(cfg.ui.appScale, 1.25, `v${v}: tamanho escolhido fica`);
  if (v < 20) same(cfg.ui.welcomed, true, `v${v}: quem já usava o app não vê as boas-vindas`);
}
{
  const { cfg } = await load({ version: 14, ui: { lang: 'pt-BR', welcomed: false }, regex: { seeded: true, saved: [] } });
  same(cfg.ui.welcomed, true, 'conversão que parou no meio não traz as boas-vindas');
}
{
  const old = { version: 11, ui: { lang: 'en', appScale: 1.1 }, regex: { seeded: true, saved: [] } };
  const converted = (await load(old)).cfg;
  bridgeState.stored = old;
  bridgeState.sets = [];
  bridgeState.listeners = [];
  const overlay = new ConfigService();
  const loading = overlay.load(false);
  await new Promise((r) => setTimeout(r, 20));
  same([overlay.loaded(), bridgeState.sets.length], [false, 0], 'overlay: espera a janela principal e não grava');
  bridgeState.listeners.forEach((cb) => cb({ ...old, version: 15 }));
  await new Promise((r) => setTimeout(r, 5));
  same(overlay.loaded(), false, 'overlay: config pela metade ainda não serve');
  bridgeState.listeners.forEach((cb) => cb(converted));
  await loading;
  same([overlay.loaded(), bridgeState.sets.length], [true, 0], 'overlay: abre com a config convertida e não grava');
  same(overlay.config(), converted, 'overlay: mesma config da janela principal');
  bridgeState.stored = converted;
  const next = new ConfigService();
  await next.load(false);
  same([next.config(), bridgeState.sets.length], [converted, 0], 'overlay: config já convertida abre na hora');
}

// Old configs (version 1, sections missing).
{
  const { cfg, error } = await load({ log: { file: 'C:/PoE2/logs/Client.txt', character: 'Zé' }, hotkeys: { prev: 'F1' } });
  ok(!error, 'v1: load não quebra');
  wellFormed(cfg, 'v1');
  same(cfg.ui.lang, 'pt-BR', 'v1: config antiga sem idioma fica em português');
  same([cfg.hotkeys.prev, cfg.hotkeys.omnikey, cfg.hotkeys.hideout, cfg.hotkeys.macroMenu], ['F1', 'Capslock', 'F5', 'F3'], 'v1: mantém o do jogador e preenche os novos');
  same(cfg.log, { file: 'C:/PoE2/logs/Client.txt', character: 'Zé' }, 'v1: log mantido');
  ok(cfg.itemInfo.omnikey === true, 'v1: omnikey ligada');
  same(globalDupes(cfg.hotkeys), [], 'v1: atalhos globais sem repetição depois das migrações');
}
{
  // v12 player: stash prices on Alt+S and F7 already taken by them.
  const { cfg } = await load({ version: 12, ui: { lang: 'pt-BR' }, hotkeys: { stashPrices: 'Alt+S' }, regex: { seeded: true, saved: [] } });
  same(cfg.hotkeys.stashPrices, 'F7', 'v13: Alt+S vai para F7');
  same(globalDupes(cfg.hotkeys), [], 'v12→18: sem atalho repetido');
}
{
  // v12 player: stash prices on Alt+S and F7 already taken by them.
  // Regression: v13 used to count liveSearch's F8 (a v17 default filled in by merge) as taken, so Alt+S stayed.
  const { cfg } = await load({ version: 12, ui: { lang: 'pt-BR' }, hotkeys: { stashPrices: 'Alt+S', next: 'F7' }, regex: { seeded: true, saved: [] } });
  ok(cfg.hotkeys.stashPrices !== 'Alt+S', `v13: Alt+S sai do baú mesmo com F7 ocupado (ficou ${cfg.hotkeys.stashPrices})`);
  same(globalDupes(cfg.hotkeys), [], 'v12→18 com F7 ocupado: sem atalho repetido');
  // Stash prices on F8 and runes on their F9 default: live search still gets a key.
  same([cfg.hotkeys.stashPrices, cfg.hotkeys.runeshape, cfg.hotkeys.liveSearch], ['F8', 'F9', 'F10'], 'v17: busca ao vivo vai para F10 com F8 e F9 ocupados');
}
{
  const { cfg } = await load({ version: 16, ui: { lang: 'en' }, hotkeys: { liveSearch: 'Alt+W' }, regex: { seeded: true, saved: [] } });
  same(cfg.hotkeys.liveSearch, 'F8', 'v17: Alt+W sai (andava com o personagem)');
}
{
  const { cfg } = await load({ version: 16, ui: { lang: 'en' }, hotkeys: { liveSearch: 'Ctrl+K' }, regex: { seeded: true, saved: [] } });
  same(cfg.hotkeys.liveSearch, 'Ctrl+K', 'v17: escolha do jogador fica');
}
{
  const { cfg } = await load({ version: 10, ui: { lang: 'en' }, hotkeys: { prev: 'Ctrl+Shift+C' }, regex: { seeded: true, saved: [] } });
  same(cfg.hotkeys.pobCompare, '', 'v11: PoB2 fica sem tecla se Ctrl+Shift+C já é do jogador');
}
{
  const { cfg } = await load({ version: 15, ui: { lang: 'en' }, hud: { scale: 0.1, sizes: { hud: 9, layouts: 'x', gems: -1 } }, regex: { seeded: true, saved: [] } });
  ok(cfg.hud.scale >= 0.6 && cfg.hud.scale <= 2, `v16: escala absurda volta para a faixa (${cfg.hud.scale})`);
  const { cfg: c2 } = await load({ version: 15, ui: { lang: 'en' }, hud: { scale: 'grande' }, regex: { seeded: true, saved: [] } });
  same(c2.hud.scale, 1, 'v16: escala que não é número vira 100%');
}

// v22: "show optionals" became the guide style.
for (const [label, guide, want] of [
  ['opcionais desligados', { showOptionals: false, autoAdvance: false }, 'rush'],
  ['opcionais ligados', { showOptionals: true, autoAdvance: true }, 'complete'],
  ['sem a opção', { autoAdvance: true }, 'complete'],
  ['valor estranho', { showOptionals: 'não' }, 'complete'],
]) {
  const { cfg, error } = await load({ version: 21, ui: { lang: 'pt-BR' }, guide, regex: { seeded: true, saved: [] } });
  ok(!error, `v22 ${label}: não quebra`);
  same(cfg.guide.style, want, `v22 ${label}: estilo ${want}`);
  ok(!('showOptionals' in cfg.guide), `v22 ${label}: showOptionals sai da config`);
  same(cfg.guide.autoAdvance, guide.autoAdvance ?? true, `v22 ${label}: avançar sozinho mantido`);
}
{
  const { cfg } = await load({ version: 1, guide: { showOptionals: false } });
  same(cfg.guide.style, 'rush', 'v1 → v22: opcionais desligados viram Rush');
  same(DEFAULTS.guide.style, 'complete', 'defaults: estilo do guia Completo');
  const again = await load({ ...cfg, guide: { ...cfg.guide, showOptionals: true } });
  same(again.cfg.guide.style, 'rush', 'v22: config já migrada não é migrada de novo');
}

// v23: the Ritual / Well / Remnant reading is open to everyone and starts off; every old config was saved with it on.
for (const [label, key, enabled, want] of [
  ['sem tecla', '', true, false],
  ['com tecla escolhida', 'Alt+R', true, true],
  ['com tecla e desligada', 'Alt+R', false, false],
]) {
  const { cfg, error } = await load({ version: 22, ui: { lang: 'en' }, hotkeys: { rewardsScan: key }, rewardsScan: { enabled, minExalted: 80 }, regex: { seeded: true, saved: [] } });
  ok(!error, `v23 ${label}: não quebra`);
  same([cfg.rewardsScan, cfg.hotkeys.rewardsScan], [{ enabled: want, minExalted: 80 }, key], `v23 ${label}`);
}
{
  const { cfg } = await load({ version: 23, ui: { lang: 'en' }, rewardsScan: { enabled: true, minExalted: 50 }, regex: { seeded: true, saved: [] } });
  same(cfg.rewardsScan.enabled, true, 'v23: ligada antes de escolher a tecla continua ligada');
  same([DEFAULTS.rewardsScan.enabled, DEFAULTS.hotkeys.rewardsScan], [false, ''], 'defaults: leitura desligada e sem tecla');
}

// Missing sections / missing hotkeys.
{
  const { cfg, error } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: true, saved: [] } });
  ok(!error, 'seções faltando: não quebra');
  wellFormed(cfg, 'seções faltando');
  same(cfg.hotkeys, DEFAULTS.hotkeys, 'sem a seção de atalhos: todos padrão');
  same(cfg.obs, DEFAULTS.obs, 'sem OBS: padrão');
}
{
  const hotkeys = { ...DEFAULTS.hotkeys };
  delete hotkeys.passiveTree;
  delete hotkeys.omnikey;
  const { cfg } = await load({ version: 18, ui: { lang: 'en' }, hotkeys, regex: { seeded: true, saved: [] } });
  same([cfg.hotkeys.passiveTree, cfg.hotkeys.omnikey], ['Alt+T', 'Capslock'], 'atalhos faltando: voltam ao padrão');
}
{
  const { cfg } = await load({ version: 18, ui: { lang: 'en' }, hotkeys: null, obs: null, regex: { seeded: true, saved: null } });
  same([cfg.hotkeys, cfg.obs], [DEFAULTS.hotkeys, DEFAULTS.obs], 'null numa seção: padrão');
  // Regression: merge() used to keep a null list (RegexState then called .some on it).
  same(cfg.regex.saved, [], 'null em regex.saved: lista vazia');
}
{
  const { cfg } = await load({ version: 18, ui: { lang: 'en' }, hotkeys: { passiveTree: '' }, regex: { seeded: true, saved: [] } });
  same(cfg.hotkeys.passiveTree, '', 'atalho apagado pelo jogador continua apagado');
}

// Wrong types. Every section must come out with the type of the default.
// Regression: merge() used to let a non-object value replace a whole default section.
for (const section of ['hud', 'hotkeys', 'regex', 'macros', 'mapInfo', 'price', 'ui', 'obs', 'tree']) {
  for (const bad of ['texto', 5, true, [1, 2]]) {
    const label = `tipo errado ${section}=${JSON.stringify(bad)}`;
    const { cfg, error } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: true, saved: [] }, [section]: bad });
    ok(!error, `${label}: load não quebra (${error?.message})`);
    if (!error) ok(isObj(cfg[section]), `${label}: seção volta a ser objeto (veio ${typeOf(cfg[section])})`);
  }
}
// Regression: merge() used to keep leaf values of the wrong type (string port, number hotkey, object list).
for (const [label, patch, pick, want] of [
  ['regex.saved objeto', { regex: { seeded: true, saved: {} } }, (c) => typeOf(c.regex.saved), 'array'],
  ['regex.saved texto', { regex: { seeded: false, saved: 'abc' } }, (c) => typeOf(c.regex.saved), 'array'],
  ['macros.items número', { macros: { items: 3 } }, (c) => typeOf(c.macros.items), 'array'],
  ['pob.profiles texto', { pob: { profiles: 'x' } }, (c) => typeOf(c.pob.profiles), 'array'],
  ['hud.opacity texto', { hud: { opacity: '0.5' } }, (c) => typeOf(c.hud.opacity), 'number'],
  ['price.statRange texto', { price: { statRange: 'dez' } }, (c) => typeOf(c.price.statRange), 'number'],
  ['obs.port texto', { obs: { port: 'abc' } }, (c) => c.obs.port, 47631],
  ['timer.enabled texto', { timer: { enabled: 'sim' } }, (c) => typeOf(c.timer.enabled), 'boolean'],
  ['hotkeys.hideout número', { hotkeys: { hideout: 5 } }, (c) => typeOf(c.hotkeys.hideout), 'string'],
]) {
  const { cfg, error } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: true, saved: [] }, ...patch });
  ok(!error, `${label}: load não quebra (${error?.message})`);
  if (!error) same(pick(cfg), want, `${label}: volta ao tipo do padrão`);
}
// Whole file is valid JSON but not an object (hand edit, or another program wrote it).
// Regression: merge() used to return a non-object file as is, and load() crashed in translateDefaults.
for (const bad of [42, 'texto', true, []]) {
  const { cfg, error } = await load(bad);
  ok(!error, `config inteira = ${JSON.stringify(bad)}: load não quebra (${error?.message})`);
  if (!error) wellFormed(cfg, `config inteira = ${JSON.stringify(bad)}`);
}

// Unknown keys and odd versions.
{
  const { cfg, error } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: true, saved: [] }, future: { x: 1 }, hotkeys: { madeUp: 'F12' } });
  ok(!error, 'chaves desconhecidas: não quebra');
  wellFormed(cfg, 'chaves desconhecidas');
}
for (const version of ['18', 'abc', null, 999, -1, 1.5]) {
  const { cfg, error } = await load({ version, ui: { lang: 'en' }, regex: { seeded: true, saved: [] } });
  ok(!error, `versão ${JSON.stringify(version)}: não quebra (${error?.message})`);
  if (!error) ok(isObj(cfg.hotkeys) && cfg.hotkeys.omnikey === 'Capslock', `versão ${JSON.stringify(version)}: atalhos ok`);
}

// OBS port: the renderer keeps it; main/src/server/obs-mirror.cjs clamps before listen (not tested here).
for (const port of [70000, -5, 0, 80, 3.5]) {
  const { error } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: true, saved: [] }, obs: { enabled: true, port } });
  ok(!error, `porta OBS ${port}: não quebra`);
}

// The farm stars replace the default list instead of merging.
{
  const { cfg } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: true, saved: [] }, mapInfo: { interest: { 'p-rarity': 1 } } });
  same(cfg.mapInfo.interest, { 'p-rarity': 1 }, 'estrelas do farm: lista do jogador substitui a padrão');
}

// Seeds keep the player's own searches and follow the language.
{
  const mine = { id: 'u1', name: 'Minha busca', category: 'Vendor', variants: ['"x"'] };
  const { cfg } = await load({ version: 18, ui: { lang: 'en' }, regex: { seeded: false, saved: [mine] } });
  same(cfg.regex.saved.map((s) => s.id), ['seed-ms', 'seed-res', 'seed-life', 'seed-lvl', 'u1'], 'exemplos entram antes das buscas do jogador');
  same([cfg.regex.saved[0].name, cfg.regex.saved[0].category], ['Boots with movement speed', 'Vendor'], 'exemplos em inglês');
}

// The ready searches follow the game language while the player has not changed them.
{
  const texts = (svc) => Object.fromEntries(svc.config().regex.saved.map((s) => [s.id, s.variants]));
  const LINES = {
    en: { 'seed-ms': '30% increased Movement Speed', 'seed-res': '+38% to Lightning Resistance', 'seed-life': '+83 to maximum Life', 'seed-lvl': '+3 to Level of all Projectile Skills' },
    pt: { 'seed-ms': 'Velocidade de movimento aumentada em 30%', 'seed-res': '+38% à resistência a dano elétrico', 'seed-life': '+83 de vida máxima', 'seed-lvl': '+3 ao nível de todas as habilidades de projétil' },
  };
  const finds = (svc, lang) => Object.entries(LINES[lang]).every(([id, line]) => texts(svc)[id].some((v) => new RegExp(v.slice(1, -1), 'i').test(line)));
  const { svc } = await load({ version: 22, ui: { lang: 'pt-BR', gameNames: 'pt' }, regex: { seeded: false, saved: [] } });
  ok(finds(svc, 'pt'), 'buscas prontas em português com o jogo em português');
  svc.patch('regex', { saved: svc.config().regex.saved.map((s) => (s.id === 'seed-ms' ? { ...s, variants: ['"minha"'] } : s)) });
  svc.patch('ui', { gameNames: 'en' });
  same(texts(svc)['seed-ms'], ['"minha"'], 'busca pronta que o jogador editou fica como está');
  same(texts(svc)['seed-life'], ['"to maximum life"'], 'busca pronta sem mudança segue o jogo');
  const old = await load({ version: 22, ui: { lang: 'pt-BR', gameNames: 'pt' }, regex: { seeded: true, saved: [{ id: 'seed-life', name: 'Vida', category: 'Vendedor', variants: ['"to maximum life"'], fav: true }, { id: 'u1', name: 'x', category: 'Vendedor', variants: ['"to maximum life"'] }] } });
  same(old.cfg.regex.saved.map((s) => s.variants[0]), ['"\\d de vida m.xima"', '"to maximum life"'], 'config antiga: só a busca pronta muda');
  same([old.cfg.regex.saved[0].name, old.cfg.regex.saved[0].fav], ['Vida', true], 'nome e estrela ficam');
  ok(finds((await load(null)).svc, 'en'), 'buscas prontas em inglês com o jogo em inglês');
}

// Changes pushed by main go through the defaults too.
{
  const { svc } = await load(null);
  const listener = bridgeState.listeners[0];
  ok(typeof listener === 'function', 'onChanged registrado');
  listener({ hotkeys: null, ui: { lang: 'en' } });
  same(svc.config().hotkeys, DEFAULTS.hotkeys, 'onChanged: atalhos nulos voltam ao padrão');
  listener({});
  ok(isObj(svc.config().hud), 'onChanged: config vazia não quebra');
}

// update()/patch(): a language change translates only the original names.
{
  const { svc } = await load({ version: 18, ui: { lang: 'pt-BR' }, regex: { seeded: false, saved: [] } });
  svc.patch('macros', { items: [...svc.config().macros.items, { id: 'm-mine', label: 'Mortes', command: '/x' }, { id: 'r1', label: 'Convidar quem sussurrou', command: '/invite {last}' }, { id: 'r2', label: 'Meu convite', command: '/invite {last}' }] });
  svc.patch('ui', { lang: 'en' });
  const c = svc.config();
  same(c.macros.items.find((m) => m.id === 'm-deaths')?.label, 'Deaths', 'idioma: macro padrão traduzida');
  same(c.macros.items.find((m) => m.id === 'm-mine')?.label, 'Mortes', 'idioma: macro do jogador não muda');
  same(['r1', 'r2'].map((id) => c.macros.items.find((m) => m.id === id)?.label), ['Invite last whisper', 'Meu convite'], 'idioma: macro pronta traduzida, a renomeada não');
  same(c.regex.saved.find((s) => s.id === 'seed-life')?.name, 'Maximum life', 'idioma: busca de exemplo traduzida');
  same(bridgeState.sets.at(-1), c, 'patch grava a config');
}

// ---------- config:get / config:set (main/src/app/ipc.cjs) ----------
const handlers = new Map();
const calls = [];
const electron = {
  app: { getPath: () => tmpRoot },
  ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: () => undefined },
  clipboard: { writeText: () => undefined },
  shell: { openPath: async () => '', openExternal: () => undefined, showItemInFolder: () => undefined },
};
const ipc = requireMain('app/ipc.cjs', {
  electron,
  real: ['app/shared.cjs', 'app/lang.cjs', 'app/security.cjs'],
  stubs: { 'windowing/overlays.cjs': { overlayWindows: () => [] } },
  calls,
});
const shared = require('../main/src/app/shared.cjs');
const writes = [];
shared.configStore = { write: (c) => (writes.push(structuredClone(c)), true) };
ipc.registerAppIpc();
const setCfg = handlers.get('config:set');
const sender = {};
ok(typeof setCfg === 'function' && typeof handlers.get('config:get') === 'function', 'ipc: handlers registrados');

shared.config = { hud: { pos: { x: 5, y: 6 }, posH: 'left', enabled: true }, hotkeys: { hideout: 'F5' }, layouts: { pos: { x: 1, y: 2 }, pinned: true } };
const before = structuredClone(shared.config);
for (const bad of [null, undefined, [], [1], 'texto', 42, true]) {
  const r = await throwsNot(() => setCfg({ sender }, bad), `ipc: config:set(${JSON.stringify(bad)})`);
  same(r, false, `ipc: config:set recusa ${JSON.stringify(bad)}`);
}
same(shared.config, before, 'ipc: recusa não mexe na config');
same(writes.length, 0, 'ipc: recusa não grava');
same(handlers.get('config:get')(), before, 'ipc: config:get devolve a config atual');

{
  const r = await setCfg({ sender }, { hud: { enabled: true, pos: { x: 999, y: 999 } }, hotkeys: { hideout: 'F5' }, layouts: { pos: null, pinned: false } });
  same(r, true, 'ipc: config válida aceita');
  same(shared.config.hud.pos, { x: 5, y: 6 }, 'ipc: posição do HUD vem do main, não da tela');
  same(shared.config.layouts.pos, { x: 1, y: 2 }, 'ipc: posição dos layouts preservada');
  same(shared.config.layouts.pinned, true, 'ipc: layouts fixado preservado');
  same(writes.at(-1), shared.config, 'ipc: grava o que ficou valendo');
  ok(!calls.some(([m, f]) => m === 'shortcuts/hotkeys.cjs' && f === 'registerHotkeys'), 'ipc: atalhos iguais não registram de novo');
}
{
  calls.length = 0;
  await setCfg({ sender }, { ...shared.config, hotkeys: { hideout: 'F9' } });
  ok(calls.some(([m, f]) => m === 'shortcuts/hotkeys.cjs' && f === 'registerHotkeys'), 'ipc: atalho mudado registra de novo');
}
for (const [label, next] of [
  ['hud texto', { hud: 'x' }],
  ['hud lista', { hud: [1, 2] }],
  ['layouts texto', { layouts: 'x' }],
  ['tree null', { tree: null }],
  ['sem nada', {}],
  ['hud.sizes texto', { hud: { sizes: 'x', scale: 'y' } }],
]) {
  shared.config = structuredClone(before);
  const r = await throwsNot(() => setCfg({ sender }, next), `ipc: ${label}`);
  same(r, true, `ipc: ${label} não quebra`);
}

// Regression: at 150% Windows gives the HUD 1 px more than asked, and every size change moved it down by that.
{
  delete require.cache[require.resolve('../main/src/app/ipc.cjs')];
  const stub = requireMain('app/ipc.cjs', {
    electron,
    real: ['app/shared.cjs', 'app/lang.cjs', 'app/security.cjs'],
    stubs: {
      'windowing/overlays.cjs': { overlayWindows: () => [] },
      'windowing/zoom.cjs': { applyZoom: () => undefined, appZoom: () => 1, hudSize: () => (shared.config?.hud?.sizes?.hud === 2 ? { width: 2054, height: 688 } : { width: 1027, height: 344 }) },
      'windowing/hud-window.cjs': { clampHudX: (x) => x, saveHudPosition: () => undefined, applyHudLock: () => undefined },
    },
    calls: [],
  });
  stub.registerAppIpc();
  const set = handlers.get('config:set');
  let bounds = { x: 100, y: 500, width: 1027, height: 345 };
  shared.hudWin = { getBounds: () => bounds, setBounds: (b) => (bounds = { ...b, height: b.height + 1 }) };
  shared.config = { hud: { layout: 'bar', sizes: { hud: 1, price: 1 } } };
  for (const price of [1.1, 1.2, 1.3]) await set({ sender }, { hud: { layout: 'bar', sizes: { hud: 1, price } } });
  same([bounds.x, bounds.y], [100, 500], 'HUD: tamanho de outro overlay não mexe nele');
  await set({ sender }, { hud: { layout: 'bar', sizes: { hud: 2, price: 1 } } });
  same(bounds.y + 688, 500 + 344, 'HUD: ao crescer, a base fica no lugar');
  await set({ sender }, { hud: { layout: 'bar', sizes: { hud: 1, price: 1 } } });
  same(bounds.y, 500, 'HUD: ida e volta acaba no mesmo lugar');
  shared.hudWin = null;
}

// Regression: two windows saving at the same moment, each from its own copy: the last one undid the other's change.
{
  delete require.cache[require.resolve('../main/src/app/ipc.cjs')];
  const told = [];
  requireMain('app/ipc.cjs', {
    electron,
    real: ['app/shared.cjs', 'app/lang.cjs', 'app/security.cjs'],
    stubs: { 'windowing/overlays.cjs': { overlayWindows: () => [], broadcastConfig: (except) => told.push(except ?? 'todas') } },
    calls: [],
  }).registerAppIpc();
  const set = handlers.get('config:set');
  const base = { price: { showSeller: false, league: 'A' }, guide: { autoAdvance: true }, macros: { items: [] } };
  shared.config = structuredClone(base);
  await set({ sender }, { ...base, price: { showSeller: true, league: 'A' } }, base);
  same(told, [sender], 'gravação comum: avisa as outras janelas');
  await set({ sender: {} }, { ...base, guide: { autoAdvance: false } }, base);
  same([shared.config.price.showSeller, shared.config.guide.autoAdvance], [true, false], 'duas janelas ao mesmo tempo: ficam as duas mudanças');
  same(told[1], 'todas', 'duas janelas ao mesmo tempo: quem gravou por último também recebe a config');
  await set({ sender }, { ...base, price: { showSeller: false, league: 'B' } });
  same(shared.config.price, { showSeller: false, league: 'B' }, 'sem a config de partida: grava o que veio');
  const { svc } = await load({ ...DEFAULTS, regex: { ...DEFAULTS.regex, seeded: true } });
  const before = svc.config();
  svc.patch('price', { showSeller: true });
  same(bridgeState.base, before, 'patch manda a config de partida');
}

fs.rmSync(tmpRoot, { recursive: true, force: true });
done();
