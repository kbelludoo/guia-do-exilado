// Usage: npm run test:unique-search (runs the Upgrader "only this unique" block from trader_bridge.lua with the PoB2 installed on this PC)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LuaHost } = require('../main/src/pob/lua-host.cjs');
const discovery = require('../main/src/pob/pob-discovery.cjs');

const root = path.resolve(import.meta.dirname, '..');
const LUA_GLOBALSINDEX = -10002;
const found = process.env.POB2_PATH || discovery.detectCommonPobInstallation?.();
const pobPath = typeof found === 'string' ? found : found?.path;
if (!pobPath) {
  console.log('PoB2 não encontrado: teste da busca por único pulado (defina POB2_PATH).');
  // 77 = skipped: npm test lists it apart instead of counting it as passed.
  process.exit(77);
}

const bridge = fs.readFileSync(path.join(root, 'main', 'src', 'pob', 'lua', 'trader_bridge.lua'), 'utf8');
const block = /-- unique search: begin([\s\S]*?)-- unique search: end/.exec(bridge)?.[1];
if (!block) {
  console.error('ERRO: bloco "unique search" não achado em trader_bridge.lua');
  process.exit(1);
}

// Each case prints rarity|name|type of the query built the same way generate_query does.
const chunk = `${block}
local unique = { rarity = "UNIQUE", title = "Adonia's Ego", baseName = "Siphoning Wand" }
local rare = { rarity = "RARE", title = "Doom Song", baseName = "Siphoning Wand" }
local function run(flag, item)
  local target = unique_search_target(flag, item)
  local q = { status = { option = "securable" } }
  apply_unique_target(q, target)
  return search_rarity(target) .. "|" .. tostring(q.name) .. "|" .. tostring(q.type)
end
local target = unique_search_target(true, unique)
local function groups(stats, keep_min)
  local q = { stats = stats }
  local dropped = apply_unique_target(q, target, keep_min)
  local out = {}
  for _, g in ipairs(q.stats) do out[#out + 1] = g.type .. tostring(g.value and g.value.min) end
  return table.concat(out, ",") .. "|" .. tostring(dropped)
end
TEST_OUT = table.concat({
  run(true, unique),
  run(false, unique),
  run(nil, unique),
  run(true, rare),
  run(true, nil),
  run(true, { rarity = "UNIQUE", title = "", baseName = "Siphoning Wand" }),
  run(true, { rarity = "UNIQUE", title = "Adonia's Ego" }),
  groups({ { type = "count", value = { min = 3 }, filters = {} }, { type = "not", filters = {} } }),
  groups({ { type = "count", value = { min = 3 }, filters = {} } }),
  groups({ { type = "weight", value = { min = 3.7 }, filters = {} } }),
  groups({ { type = "weight", value = { min = 3.7 }, filters = {} } }, true),
}, ";")
`;

const host = new LuaHost(pobPath);
host.api.luaL_openlibs(host.L);
host._dostring(chunk, 'unique-search-test');
host.api.lua_getfield(host.L, LUA_GLOBALSINDEX, 'TEST_OUT');
const got = host._readLuaString(-1).split(';');
host.close();

const want = [
  "unique|Adonia's Ego|Siphoning Wand",
  'nonunique|nil|nil',
  'nonunique|nil|nil',
  'nonunique|nil|nil',
  'nonunique|nil|nil',
  'nonunique|nil|nil',
  "unique|Adonia's Ego|nil",
  // The unique may have none of the heaviest mods: nothing may be demanded of it (Headhunter gave 0 of 617).
  'notnil|true',
  'andnil|true',
  'weight0|false',
  'weight3.7|false',
];
let errors = 0;
want.forEach((w, i) => {
  if (got[i] !== w) {
    errors++;
    console.error(`ERRO: caso ${i + 1}\n  veio:     ${got[i]}\n  esperado: ${w}`);
  }
});
const { normalizeAnonymousQuery } = require('../main/src/pob/pob-trader.cjs');
const signedOut = (name) => normalizeAnonymousQuery({ mod_weights: [{ id: 'explicit.stat_1', weight: 5, mean_stat_diff: 2 }], anonymous_post_body: { query: { ...(name && { name }), stats: [{ type: 'and', filters: [] }] }, sort: { price: 'asc' } } }).anonymous_post_body.query.stats[0].type;
for (const [name, type] of [["Adonia's Ego", 'and'], ['', 'count']]) {
  if (signedOut(name) !== type) {
    errors++;
    console.error(`ERRO: sem login, "${name}" deveria sair com o grupo ${type}`);
  }
}
if (errors) process.exit(1);
console.log(`busca por único do Upgrader: ${want.length + 2} conferências OK`);
