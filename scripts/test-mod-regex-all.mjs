// "All equipment": every class gets every equipment modifier; each token must still find only its own line.
// The classes do not depend on each other, so they are split among worker threads. Usage: npm run test:regex-all
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { BASE_CLASS_IDS } = await import('../renderer/src/web/stash-search/base-classes.ts');

if (isMainThread) await runAll();
else parentPort.postMessage(await checkClasses(workerData));

async function runAll() {
  const threads = Math.min(4, os.availableParallelism(), BASE_CLASS_IDS.length);
  const runWorker = (ids) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: ids });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', (code) => code && reject(new Error(`worker saiu com o código ${code}`)));
    });
  const results = await Promise.all(Array.from({ length: threads }, (_, t) => runWorker(BASE_CLASS_IDS.filter((_id, i) => i % threads === t))));
  const errors = results.flatMap((r) => r.errors);
  const checked = results.reduce((sum, r) => sum + r.checked, 0);
  if (!checked) errors.push('nenhum mod conferido em "todos os equipamentos"');
  for (const msg of errors.slice(0, 30)) console.log('ERRO: ' + msg);
  console.log(errors.length ? `${errors.length} erro(s) em ${checked} buscas` : `Tudo certo: ${checked} buscas conferidas com todos os equipamentos.`);
  // Not process.exit(): with worker threads, Node sometimes never ends.
  process.exitCode = errors.length ? 1 : 0;
}

async function checkClasses(ids) {
  const { statLines, modTokens, hasMin, mergeModData } = await import('../renderer/src/web/stash-search/mod-regex.ts');
  const dir = path.join(import.meta.dirname, '..', 'renderer', 'public', 'data', 'regex');
  const errors = [];
  let checked = 0;
  const fail = (msg) => errors.push(msg);
  const sample = (line, n) => line.replace(/#/g, String(n));
  const load = (id) => {
    const file = path.join(dir, `${id}.json`);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  };
  const byId = new Map(BASE_CLASS_IDS.map((id) => [id, load(id)]));
  const equip = [...byId.values()].filter(Boolean);
  for (const id of ids) {
    const own = byId.get(id);
    if (!own) {
      fail(`classe ${id} sem arquivo de dados`);
      continue;
    }
    const merged = mergeModData(own, equip);
    const lines = statLines(merged);
    const ownLines = statLines(own);
    const ownKeys = new Set(ownLines.map((l) => l.key));
    if (lines.filter((l) => ownKeys.has(l.key)).length !== ownKeys.size) fail(`${id}: perdeu mods próprios ao juntar`);
    for (const l of ownLines) if (lines.find((x) => x.key === l.key).gen !== l.gen) fail(`${id}: "${l.en}" trocou de lado (prefixo/sufixo) ao juntar`);
    for (const lang of ['en', 'pt']) {
      const tokens = modTokens(merged, lang);
      const of = (l) => (lang === 'pt' ? l.pt : l.en);
      const texts = [...lines.map(of), ...lines.flatMap((x) => x.alt.map((a) => a[lang])), ...merged.extra[lang]];
      for (const l of lines) {
        const term = tokens.term(l.key);
        if (!term) {
          fail(`todos (${id}) ${lang}: sem token para "${of(l)}"`);
          continue;
        }
        const rx = new RegExp(term, 'i');
        checked++;
        if (!rx.test(sample(of(l), 7))) fail(`todos (${id}) ${lang}: "${term}" não acha "${of(l)}"`);
        const mine = [of(l), ...l.alt.map((a) => a[lang])].map((o) => o.toLowerCase());
        for (const o of texts) if (!mine.includes(o.toLowerCase()) && rx.test(sample(o, 7))) fail(`todos (${id}) ${lang}: "${term}" de "${of(l)}" também acha "${o}"`);
        if (hasMin(l)) {
          const min = new RegExp(tokens.term(l.key, 45), 'i');
          if (!min.test(sample(of(l), 45)) || min.test(sample(of(l), 12))) fail(`todos (${id}) ${lang}: mínimo errado em "${of(l)}" (${min.source})`);
        }
      }
    }
  }
  return { errors, checked };
}
