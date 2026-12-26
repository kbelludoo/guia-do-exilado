// Runs every "test:*" script of package.json, a few at a time, and sums up.
// Usage: npm test            (all)
//        npm test -- craft   (only the ones whose name contains "craft")
import { exec } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const scripts = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
const filter = process.argv[2] || '';
// debug-items is a report on the player's own debug-itens.log, not a test: run it by name.
const SKIP = new Set(['test:debug-items']);
// A test that cannot run here at all (PoB2 missing) exits with 77: listed as skipped, not passed or failed.
const SKIPPED_EXIT = 77;
const names = Object.keys(scripts).filter((n) => n.startsWith('test:') && !SKIP.has(n) && n.includes(filter));

if (!names.length) {
  console.log(`Nenhum script de teste com "${filter}".`);
  process.exit(1);
}
const failed = [];
const skipped = [];
// Resolves with the exit code; a script killed by the time limit has none and counts as failed.
const run = (name) =>
  new Promise((resolve) => {
    // Names come from package.json and are plain "test:xxx" words; one command string keeps the shell from re-joining args.
    const child = exec(`npm run -s ${name}`, { cwd: ROOT, encoding: 'utf8', timeout: 5 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 }, (_err, stdout, stderr) =>
      resolve({ status: child.exitCode, out: `${stdout}${stderr}` }),
    );
  });
const queue = names.filter((n) => /^test:[\w-]+$/.test(n));
async function worker() {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const t0 = Date.now();
    const r = await run(name);
    const ms = Date.now() - t0;
    if (r.status === 0) console.log(`ok   ${name} (${ms} ms)`);
    else if (r.status === SKIPPED_EXIT) {
      skipped.push(name);
      console.log(`pulado ${name} (${ms} ms)`);
    } else {
      failed.push(name);
      console.log(`FAIL ${name} (${ms} ms)`);
      const out = r.out.trim().split(/\r?\n/).slice(-8).join('\n    ');
      if (out) console.log('    ' + out);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(4, os.availableParallelism()) }, worker));
const ran = names.length - skipped.length;
console.log(`\n${ran - failed.length}/${ran} scripts de teste passaram.`);
if (skipped.length) console.log(`Pulados (${skipped.length}): ${skipped.join(', ')}`);
if (failed.length) {
  console.log('Falharam: ' + failed.join(', '));
  process.exit(1);
}
