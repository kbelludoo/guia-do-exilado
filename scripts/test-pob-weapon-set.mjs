// Real PoB2 engine (skipped without it): a build that fights with weapon set 2 is compared and searched by the weapons of that set.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pobPath = path.join(process.env.APPDATA || '', 'Path of Building Community (PoE2)');
if (!fs.existsSync(path.join(pobPath, 'Launch.lua'))) {
  console.log('conjunto de armas: PULADO (PoB2 não instalado)');
  process.exit(77);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-weapon-set-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => dir }, dialog: {}, ipcMain: { handle() {}, on() {} } };
  return load.call(this, request, ...rest);
};
const { PobWorker } = createRequire(import.meta.url)('../main/src/pob/pob-worker.cjs');

const first = fs.readFileSync(path.join(root, 'scripts/fixtures/follow/pob-zahduk.xml'), 'utf8');
// The same character with its weapons, and the passives of each set, the other way round.
const second = first
  .replace(/name="Weapon ([12]) Swap"/g, 'name="Weapon $1 Old"')
  .replace(/name="Weapon ([12])"/g, 'name="Weapon $1 Swap"')
  .replace(/name="Weapon ([12]) Old"/g, 'name="Weapon $1"')
  .replace(/slot="Weapon ([12])"/g, 'slot="Weapon $1 Swap"')
  .replace(/<(\/?)WeaponSet([12])\b/g, (_, slash, n) => `<${slash}WeaponSet${3 - n}`)
  .replace(/useSecondWeaponSet="(?:false|nil)"/g, 'useSecondWeaponSet="true"');
assert.notEqual(second, first);
assert.match(second, /useSecondWeaponSet="true"/);

const bow = 'Item Class: Bows\nRarity: Rare\nTest Thing\nObliterator Bow\n--------\nItem Level: 82\n--------\nAdds 30 to 50 Physical Damage\n175% increased Physical Damage';
const mace = 'Item Class: One Hand Maces\nRarity: Rare\nTest Thing\nWooden Club\n--------\nItem Level: 82\n--------\n20% increased Physical Damage';

const worker = new PobWorker(dir, () => {});
const run = async (xml, name) => {
  const buildPath = path.join(dir, `${name}.xml`);
  fs.writeFileSync(buildPath, xml);
  const build = { pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout: '' };
  const meta = await worker.traderGetMeta(build);
  assert.ok(meta.ok, JSON.stringify(meta).slice(0, 300));
  const deltas = [];
  const lines = [];
  for (const itemRaw of [bow, mace]) {
    const r = await worker.evaluateItem({ ...build, itemRaw });
    assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
    lines.push(r.data.slots.map((s) => [s.pob_slot, s.presentation.pob_lines]));
    deltas.push(r.data.slots.map((s) => [s.pob_slot, s.presentation.verdict, s.presentation.rows.find((x) => x.key === 'primary_offense')?.percent_delta?.toFixed(1)]));
  }
  return { weapons: meta.data.slots.filter((s) => /^Weapon/.test(s.slot_name)).map((s) => [s.slot_name, s.equipped?.name]), deltas, lines };
};

let failed = false;
try {
  const a = await run(first, 'set1');
  const b = await run(second, 'set2');
  assert.deepEqual(b.weapons, a.weapons.map(([slot, name]) => [`${slot} Swap`, name]));
  assert.deepEqual(b.deltas, a.deltas);
  assert.ok(a.lines.flat().some(([, l]) => l?.length), 'as linhas do PoB2 vêm');
  assert.deepEqual(b.lines, a.lines);
  assert.ok(a.deltas.flat().some(([, , delta]) => delta && Number(delta) !== 0), 'a troca de arma tem que mudar o dano');
  console.log('conjunto de armas (motor real): OK', JSON.stringify(b.deltas));
} catch (err) {
  failed = true;
  console.error('ERRO: conjunto de armas\n', err.message);
} finally {
  await worker.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
