// Usage: npm run test:card-tiers (runs the Upgrader card tier lookup from trader_bridge.lua with the PoB2 installed on this PC)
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
  console.log('PoB2 não encontrado: teste dos tiers do Upgrader pulado (defina POB2_PATH).');
  // 77 = skipped: npm test lists it apart instead of counting it as passed.
  process.exit(77);
}

const bridge = fs.readFileSync(path.join(root, 'main', 'src', 'pob', 'lua', 'trader_bridge.lua'), 'utf8');
const block = /-- card tiers: begin([\s\S]*?)-- card tiers: end/.exec(bridge)?.[1];
if (!block) {
  console.error('ERRO: bloco "card tiers" não achado em trader_bridge.lua');
  process.exit(1);
}

// Real trade listing shape (ring from the price check tape) plus a hybrid and a two-line mod.
const apiItem = {
  implicitMods: [{ description: '+21% to [Resistances|Cold Resistance]', mods: [{ level: 15 }] }],
  explicitMods: [
    { description: '+97 to maximum Life', mods: [{ name: 'Rotund', tier: 'P2' }] },
    { description: '+37% to [Resistances|Fire Resistance]', mods: [{ name: 'of Magma', tier: 'S2' }] },
    { description: '+50 to [Spirit]', mods: [{ tier: 'P1' }, { tier: 'S3' }] },
    { description: 'Adds 5 to 227 Lightning Damage\n+10% to Critical Hit Chance', mods: [{ tier: 'P1' }] },
    'old text format',
  ],
  craftedMods: [{ description: '15% increased Attack Speed', mods: [{ tier: 'S2' }] }],
};

const toLua = (v) => {
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return `{ ${v.map(toLua).join(', ')} }`;
  return `{ ${Object.entries(v).map(([k, x]) => `${k} = ${toLua(x)}`).join(', ')} }`;
};

const lines = [
  '+97 to maximum Life',
  '+37% to Fire Resistance',
  '+50 to Spirit',
  'Adds 5 to 227 Lightning Damage',
  '+10% to Critical Hit Chance',
  '15%   increased Attack Speed',
  '+21% to Cold Resistance',
  'old text format',
  'Not on the item',
];
const chunk = `${block}
local tiers = tiers_by_text(${toLua(apiItem)})
local out = {}
for _, l in ipairs(${toLua(lines)}) do table.insert(out, tiers[tier_key(l)] or "-") end
local nilSafe = next(tiers_by_text(nil)) == nil and next(tiers_by_text({ explicitMods = "x" })) == nil
TEST_OUT = table.concat(out, "|") .. "|" .. tostring(nilSafe)
`;

const host = new LuaHost(pobPath);
host.api.luaL_openlibs(host.L);
host._dostring(chunk, 'card-tiers-test');
host.api.lua_getfield(host.L, LUA_GLOBALSINDEX, 'TEST_OUT');
const got = host._readLuaString(-1);
host.close();

const want = ['P2', 'S2', 'P1 + S3', 'P1', 'P1', 'S2', '-', '-', '-', 'true'].join('|');
if (got !== want) {
  console.error(`ERRO: tiers do Upgrader\n  veio:     ${got}\n  esperado: ${want}`);
  process.exit(1);
}
console.log('tiers do Upgrader: 10 conferências OK');
