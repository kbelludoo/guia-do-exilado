// Usage: npm run test:export-save
// CSV/JSON export (IPC export:save in main/src/app/ipc.cjs) with the Sessions CSV lines: what Excel gets on disk.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const ipcFile = path.join(root, 'main', 'src', 'app', 'ipc.cjs');
const { csvLine } = await import(pathToFileURL(path.join(root, 'renderer/src/web/map-check/session-core.ts')).href);

const docs = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-export-'));
const handlers = {};
const electron = {
  app: { getPath: () => docs },
  ipcMain: { handle: (ch, fn) => (handlers[ch] = fn), on: () => {} },
  clipboard: {},
  shell: {},
};
// Every other module ipc.cjs needs is a stand-in: only export:save runs here.
const anything = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : anything), apply: () => anything });
const keep = new Set(['./lang.cjs']);
const originalLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (parent?.filename === ipcFile) {
    if (request === 'electron') return electron;
    if (request.startsWith('.') && !keep.has(request)) return anything;
  }
  return originalLoad.call(this, request, parent, ...rest);
};
require(ipcFile).registerAppIpc();
Module._load = originalLoad;

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log('ok   ' + name);
  } catch (err) {
    failed++;
    console.log('FAIL ' + name + '\n     ' + err.message);
  }
}

const save = (fileName, content) => handlers['export:save'](null, { fileName, content });
const dir = path.join(docs, 'Guia do Exilado');

test('CSV das sessões: BOM, ponto e vírgula, CRLF e acentos', () => {
  const csv = [['Data', 'Início', 'Personagem', 'Jogado'], ['21/12/2026', '01:00', 'Ação "Ç"', '1h 05m']].map(csvLine).join('\r\n');
  const file = save('sessoes.csv', csv);
  assert.equal(path.dirname(file), dir);
  const buf = fs.readFileSync(file);
  assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8 para o Excel');
  const text = buf.subarray(3).toString('utf8');
  assert.equal(text, '"Data";"Início";"Personagem";"Jogado"\r\n"21/12/2026";"01:00";"Ação ""Ç""";"1h 05m"');
});

test('JSON sai sem BOM', () => {
  const file = save('backup.json', '{"a":1}');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}');
});

test('nome com pasta, extensão estranha ou nome reservado do Windows vira o nome padrão', () => {
  for (const bad of ['..\\..\\evil.csv', '../x.exe', 'nul.csv', 'COM1.json', '', null]) {
    const file = save(bad, 'x');
    assert.equal(path.dirname(file), dir, String(bad));
    assert.doesNotMatch(path.basename(file), /[\\/]/);
  }
  assert.equal(path.basename(save('../x.exe', 'x')), 'campanhas-poe2.csv');
  assert.equal(path.basename(save('nul.csv', 'x')), 'campanhas-poe2.csv');
});

fs.rmSync(docs, { recursive: true, force: true });
if (failed) process.exit(1);
