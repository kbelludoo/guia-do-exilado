// Real PoB2 engine (skipped without it): PoB2 0.28 has a type for each kind of shield and for quarterstaves; the Upgrader still finds their mods.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pobPath = path.join(process.env.APPDATA || '', 'Path of Building Community (PoE2)');
if (!fs.existsSync(path.join(pobPath, 'Launch.lua'))) {
  console.log('tipos de escudo e bastão: PULADO (PoB2 não instalado)');
  process.exit(77);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-types-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => dir }, dialog: {}, ipcMain: { handle() {}, on() {} } };
  return load.call(this, request, ...rest);
};
const require = createRequire(import.meta.url);
const { PobWorker } = require('../main/src/pob/pob-worker.cjs');
const { LuaHost } = require('../main/src/pob/lua-host.cjs');

const buildPath = path.join(dir, 'build.xml');
fs.copyFileSync(path.join(root, 'scripts/fixtures/follow/pob-zahduk.xml'), buildPath);
const build = { pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout: '' };
const item = (cls, base, ...mods) => `Item Class: ${cls}\nRarity: Rare\nTest Thing\n${base}\n--------\nItem Level: 82\n--------\n${mods.join('\n')}`;
const LIFE = '+30 to maximum Life';

// The engine in this process, to break and mend PoB's generator from the inside without touching its folder.
function openEngine() {
  const host = new LuaHost(pobPath);
  host.boot();
  host._dostring('function print() end ConPrintf = print', 'test');
  host.dispatchBridge('load_build', { path: buildPath, context: 'MAP', revision: '1' });
  const on = (cls, base) => ({ slot_name: cls === 'Quarterstaves' ? 'Weapon 1' : 'Weapon 2', baseline_item_raw: item(cls, base, LIFE) });
  const search = (cls, base, more = {}) => {
    try {
      const q = host.dispatchTrader('generate_query', { ...on(cls, base), stat_weights: [{ stat: 'TotalEHP', weightMult: 1 }], ...more });
      return { filters: q.full_filter_count };
    } catch (err) {
      return { code: err.code, message: err.message };
    }
  };
  const list = (cls, base) => host.dispatchTrader('list_slot_mods', on(cls, base));
  return { host, lua: (code) => host._dostring(code, 'test'), search, list };
}

function checkOrder() {
  const { host, list } = openEngine();
  try {
    const first = list('Shields', 'Golden Shield');
    if (first.item_category !== 'TowerShield') return 'só no PoB2 0.28';
    const texts = list('Shields', 'Splintered Tower Shield').mods.filter((m) => m.mod_type === 'Explicit').map((m) => m.text);
    assert.ok(texts.includes('# to Strength'), 'Golden Shield antes: o escudo de torre perde Força');
    assert.ok(!texts.some((t) => /Evasion Rating/.test(t)), 'Golden Shield antes: o escudo de torre ganha Evasão');
    return 'OK';
  } finally {
    host.close();
  }
}

function checkFailure() {
  const { host, lua, search, list } = openEngine();
  const BUCKLER = ['Bucklers', 'Leather Buckler'];
  try {
    if (list('Shields', 'Golden Shield').item_category !== 'TowerShield') return 'só no PoB2 0.28';
    lua(`common.classes.TradeQueryGenerator = nil; real_load, tries = LoadModule, 0
      function LoadModule(name, ...)
        if name == "Classes/TradeQueryGenerator" then tries = tries + 1; error("broken on purpose") end
        return real_load(name, ...)
      end`);
    const broken = search(...BUCKLER);
    assert.equal(broken.code, 'TYPE_MODS_FAILED');
    assert.match(broken.message, /broken on purpose/);
    assert.equal(search(...BUCKLER, { include_runes: true }).code, 'TYPE_MODS_FAILED', 'só runas não passam por resposta completa');
    assert.ok(list(...BUCKLER).mods.length, 'a lista de mods ainda abre');
    lua('assert(tries == 1, "tried again at each call: " .. tries)');
    assert.equal(search('Quarterstaves', 'Wrapped Quarterstaff', { stat_weights: [{ stat: 'FullDPS', weightMult: 1 }, { stat: 'TotalEHP', weightMult: 0.5 }] }).code, 'TYPE_MODS_FAILED', 'bastão: os poucos mods que o PoB2 já traz não passam por resposta completa');
    assert.equal(search(...BUCKLER, { required_mods: [{ id: 'explicit.stat_3299347043', min: 50 }] }).code, undefined, 'mod pedido pelo jogador ainda busca');
    assert.ok(host.dispatchTrader('generate_query', { slot_name: 'Ring 1' }).full_filter_count > 3, 'os outros espaços seguem normais');
    // Every mod refused, as if a new PoB2 had another name for ProcessMod.
    lua('LoadModule = real_load; common.classes.TradeQueryGenerator = {}');
    assert.equal(search('Targes', 'Hardwood Targe').code, 'TYPE_MODS_FAILED');
    lua('common.classes.TradeQueryGenerator = nil; local now = os.time; os.time = function() return now() + 61 end');
    assert.ok(search(...BUCKLER).filters > 3, 'volta sozinho quando a leitura funciona de novo');
    return 'OK';
  } finally {
    host.close();
  }
}

const worker = new PobWorker(dir, () => {});
const must = (reply) => {
  assert.ok(reply.ok, JSON.stringify(reply).slice(0, 400));
  return reply.data;
};

let failed = false;
try {
  must(await worker.loadBuild(build));
  const seen = [];
  for (const [slotName, cls, base, query, wanted] of [
    ['Weapon 2', 'Targes', 'Hardwood Targe', 'armour.targe', ['maximum Life', 'increased Block chance']],
    ['Weapon 2', 'Shields', 'Splintered Tower Shield', 'armour.towershield', ['maximum Life', 'increased Block chance']],
    ['Weapon 2', 'Shields', 'Blazon Crest Shield', 'armour.crestshield', ['maximum Life', 'increased Block chance']],
    ['Weapon 2', 'Bucklers', 'Leather Buckler', 'armour.buckler', ['maximum Life', 'increased Block chance']],
    ['Weapon 1', 'Quarterstaves', 'Wrapped Quarterstaff', 'weapon.warstaff', ['increased Physical Damage', 'increased Attack Speed']],
  ]) {
    const on = { ...build, slotName, baselineItemRaw: item(cls, base, slotName === 'Weapon 2' ? LIFE : '30% increased Physical Damage') };
    const { mods } = must(await worker.traderListSlotMods(on));
    const texts = mods.filter((m) => m.mod_type === 'Explicit').map((m) => m.text);
    for (const w of wanted) assert.ok(texts.some((t) => t.includes(w)), `${base}: falta "${w}" em ${texts.length} mods`);
    assert.ok(texts.length >= 25, `${base}: só ${texts.length} mods`);
    const reply = await worker.traderGenerateQuery({ ...on, statWeights: [{ stat: 'FullDPS', weight: 1 }, { stat: 'TotalEHP', weight: 1 }] });
    const found = must(reply);
    seen.push([base, texts.length, found.mod_weights.length]);
    if (/^(armour|weapon)\./.test(found.category_query)) assert.ok([query, 'armour.shield', 'weapon.staff'].includes(found.category_query), found.category_query);
    assert.ok(found.mod_weights.length > 3, `${base}: ${found.mod_weights.length} mods com peso`);
    if (slotName === 'Weapon 1') {
      assert.ok(mods.some((m) => m.mod_type === 'Implicit' && /Block chance/.test(m.text)), `${base}: sem o implícito de bloqueio`);
      continue;
    }
    const withRunes = must(await worker.traderGenerateQuery({ ...on, includeRunes: true, statWeights: [{ stat: 'TotalEHP', weight: 1 }] }));
    assert.ok(withRunes.mod_weights.some((m) => m.id.startsWith('rune.') && /maximum Life$/.test(m.text)), `${base}: sem as runas de armadura`);
  }
  console.log('tipos de escudo e bastão (motor real): OK', JSON.stringify(seen), '| ordem:', checkOrder(), '| falha:', checkFailure());
} catch (err) {
  failed = true;
  console.error('ERRO: tipos de escudo e bastão\n', err.message);
} finally {
  await worker.shutdown();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
