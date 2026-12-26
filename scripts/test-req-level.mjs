// Usage: npm run test:req-level (runs the Upgrader "requirement level" block from trader_bridge.lua with the PoB2 installed on this PC)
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
  console.log('PoB2 não encontrado: teste do nível exigido pulado (defina POB2_PATH).');
  // 77 = skipped: npm test lists it apart instead of counting it as passed.
  process.exit(77);
}

const bridge = fs.readFileSync(path.join(root, 'main', 'src', 'pob', 'lua', 'trader_bridge.lua'), 'utf8');
const block = /-- requirement level: begin([\s\S]*?)-- requirement level: end/.exec(bridge)?.[1];
if (!block) {
  console.error('ERRO: bloco "requirement level" não achado em trader_bridge.lua');
  process.exit(1);
}

// Requirements as the trade site sent them for real boots (20/12/2026): item level 70, requires level 54.
const chunk = `local m_floor = math.floor
${block}
local function run(item) return tostring(requirement_level(item)) end
TEST_OUT = table.concat({
  run({ ilvl = 70, requirements = {
    { name = "Level", values = { { "54", 0 } }, displayMode = 0, type = 62 },
    { name = "[Strength|Str]", values = { { "40", 0 } }, displayMode = 1, type = 63 },
  } }),
  run({ ilvl = 58, requirements = { { name = "[Strength|Strength]", values = { { "60", 0 } }, type = 63 } } }),
  run({ requirements = { { name = "Nível", values = { { "61", 0 } }, type = 62 } } }),
  run({ requirements = { { name = "Level", values = { { "45", 0 } } } } }),
  run({ ilvl = 80 }),
  run(nil),
  run({ requirements = { { type = 62, values = {} } } }),
}, ";")
`;

const host = new LuaHost(pobPath);
host.api.luaL_openlibs(host.L);
host._dostring(chunk, 'req-level-test');
host.api.lua_getfield(host.L, LUA_GLOBALSINDEX, 'TEST_OUT');
const got = host._readLuaString(-1).split(';');
host.close();

const want = ['54', 'nil', '61', '45', 'nil', 'nil', 'nil'];
let errors = 0;
want.forEach((w, i) => {
  if (got[i] !== w) {
    errors++;
    console.error(`ERRO: caso ${i + 1}\n  veio:     ${got[i]}\n  esperado: ${w}`);
  }
});
if (errors) process.exit(1);
console.log(`nível exigido do Upgrader: ${want.length} conferências OK`);
