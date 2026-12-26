// Real PoB2 engine (skipped without it): every loadout of the build is listed, and choosing one really changes the tree and the items.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pobPath = path.join(process.env.APPDATA || '', 'Path of Building Community (PoE2)');
if (!fs.existsSync(path.join(pobPath, 'Launch.lua'))) {
  console.log('conjuntos (loadouts): PULADO (PoB2 não instalado)');
  process.exit(77);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-loadouts-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => dir }, dialog: {}, ipcMain: { handle() {}, on() {} } };
  return load.call(this, request, ...rest);
};
const { PobWorker } = createRequire(import.meta.url)('../main/src/pob/pob-worker.cjs');

const xml = fs.readFileSync(path.join(root, 'scripts/fixtures/follow/pob-zahduk.xml'), 'utf8');
const [spec, items, config] = [/<Spec [\s\S]*?<\/Spec>/, /<ItemSet [\s\S]*?<\/ItemSet>/, /<ConfigSet [\s\S]*?<\/ConfigSet>/].map((re) => re.exec(xml)[0]);
const titled = (part, title, id) =>
  part.replace(/^<\w+ [^>]*>/, (tag) => tag.replace(/ title="[^"]*"/, '').replace(/ id="[^"]*"/, ` id="${id}"`).replace(/^<\w+/, `$& title="${title}"`));
// The same build with one tree, item set and config set per name; `version` is the game version of the trees.
const withLoadouts = (names, version) => {
  const each = (part) => () => names.map((n, i) => titled(part, n, String(i + 1))).join('');
  return xml
    .replace(spec, () => each(spec)().replace(/treeVersion="[^"]*"/g, version ? `treeVersion="${version}"` : '$&'))
    .replace(items, each(items))
    .replace(config, each(config));
};
const [newest, older] = fs
  .readdirSync(path.join(pobPath, 'TreeData'))
  .filter((v) => /^\d+_\d+$/.test(v))
  .sort((a, b) => Number(b.split('_')[0]) - Number(a.split('_')[0]) || Number(b.split('_')[1]) - Number(a.split('_')[1]));

const worker = new PobWorker(dir, () => {});
let failed = false;
try {
  for (const [label, names, version] of [
    ['árvore de versão antiga', ['Mapa', 'Chefe'], ''],
    ['árvore atual', ['Mapa', 'Chefe'], newest],
    ['ligados por {1}', ['Mapa {1}', 'Chefe {2}'], ''],
  ]) {
    const buildPath = path.join(dir, `${names[0].length}${version}.xml`);
    fs.writeFileSync(buildPath, withLoadouts(names, version));
    const on = async (loadout) => {
      const r = await worker.loadBuild({ pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout });
      assert.ok(r.ok, JSON.stringify(r).slice(0, 300));
      const { loadouts, tree_sets, item_sets } = r.data.presets;
      return { names: loadouts.loadouts.map((l) => l.name), active: loadouts.active, tree: tree_sets.active_index, items: Number(item_sets.active_id) };
    };
    assert.deepEqual(await on(''), { names, active: names[0], tree: 1, items: 1 }, label);
    assert.deepEqual(await on(names[1]), { names, active: names[1], tree: 2, items: 2 }, `${label}: segundo escolhido`);
    assert.deepEqual(await on(names[0]), { names, active: names[0], tree: 1, items: 1 }, `${label}: de volta ao primeiro`);
    const missing = await worker.loadBuild({ pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout: 'Apagado' });
    assert.equal(missing.code, 'LOADOUT_NOT_FOUND', `${label}: um que não existe avisa, em vez de mostrar os números de outro`);
  }
  // The loadout chosen before is gone from the build: PoB2's own search breaks on a "{2}" that no set has any more.
  for (const [names, i] of [[['Mapa {1}', 'Extra {3}'], 0], [['Mapa {1}'], 1], [['Mapa', 'Chefe'], 2]]) {
    const buildPath = path.join(dir, `gone${i}.xml`);
    fs.writeFileSync(buildPath, withLoadouts(names, newest));
    const load = (loadout) => worker.loadBuild({ pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout });
    const gone = await load('Chefe {2}');
    assert.equal(gone.code, 'LOADOUT_NOT_FOUND', `${names}: "{2}" que sumiu (${gone.error})`);
    assert.equal((await load(names[0])).data?.presets.loadouts.active, names[0], `${names}: o motor segue bom depois disso`);
  }
  // The item set of "Chefe" was renamed in PoB2: its tree with the items of "Mapa" would be a mix.
  for (const [i, version] of ['', newest].entries()) {
    const buildPath = path.join(dir, `half${i}.xml`);
    fs.writeFileSync(buildPath, withLoadouts(['Mapa', 'Chefe'], version).replace(/(<ItemSet [^>]*title=")Chefe"/, '$1Boss"'));
    const half = await worker.loadBuild({ pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout: 'Chefe' });
    assert.equal(half.code, 'LOADOUT_NOT_FOUND', 'conjunto pela metade avisa, em vez de misturar');
  }
  // PoB2 names the loadout of an older tree "[0_5] Mapa"; the sets were given that name by hand.
  const prefixed = path.join(dir, 'prefixed.xml');
  fs.writeFileSync(prefixed, withLoadouts(['Mapa', 'Chefe'], older).replace(/(<(?:ItemSet|ConfigSet) [^>]*title=")/g, `$1[${older}] `));
  for (const [loadout, active, i] of [['Chefe', 'Chefe', 2], ['Mapa', 'Mapa', 1]]) {
    const r = await worker.loadBuild({ pobPath, buildPath: prefixed, context: 'MAP', itemSet: '', treeSet: '', loadout });
    assert.ok(r.ok, `"[${older}] ${loadout}" abre: ${r.code}`);
    const { loadouts, tree_sets, item_sets } = r.data.presets;
    assert.deepEqual([loadouts.loadouts.map((l) => l.name), loadouts.active, tree_sets.active_index, Number(item_sets.active_id)], [['Mapa', 'Chefe'], active, i, i], `"[${older}] ${loadout}"`);
  }
  // The build as it is, with one of each: a tree of an older game version used to show up twice, as "Default" and "[0_5] Default".
  const plain = path.join(dir, 'plain.xml');
  fs.writeFileSync(plain, xml);
  const one = await worker.loadBuild({ pobPath, buildPath: plain, context: 'MAP', itemSet: '', treeSet: '', loadout: '' });
  assert.deepEqual(one.data.presets.loadouts.loadouts.map((l) => l.name), ['Default'], 'build com um conjunto só');
  // One tree for two loadouts: the active one is a name of the list.
  const shared = path.join(dir, 'shared.xml');
  const two = withLoadouts(['Mapa {1}', 'Mapa {2}'], newest).replace(/<Spec [\s\S]*<\/Spec>/, () => titled(spec, 'Mapa {1,2}', '1').replace(/treeVersion="[^"]*"/, `treeVersion="${newest}"`));
  fs.writeFileSync(shared, two);
  for (const [loadout, active] of [['', 'Mapa {1}'], ['Mapa {2}', 'Mapa {2}']]) {
    const r = await worker.loadBuild({ pobPath, buildPath: shared, context: 'MAP', itemSet: '', treeSet: '', loadout });
    const { loadouts } = r.data.presets;
    assert.deepEqual([loadouts.loadouts.map((l) => l.name).sort(), loadouts.active], [['Mapa {1}', 'Mapa {2}'], active], `uma árvore para dois conjuntos: ${loadout || 'ao abrir'}`);
  }
  console.log('conjuntos (loadouts, motor real): OK');
} catch (err) {
  failed = true;
  console.error('ERRO: conjuntos (loadouts)\n', err.message);
} finally {
  await worker.shutdown();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
