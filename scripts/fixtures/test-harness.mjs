// Test-only loaders: run Angular services/components and Electron main modules in plain Node, without touching app code.
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');

// Removes `@Name(...)` decorators (Node's type stripping cannot run them); strings and templates inside are skipped.
function stripDecorators(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const m = /^@[A-Za-z_]\w*\(/.exec(src.slice(i, i + 64));
    const lineStart = i === 0 || /\n\s*$/.test(src.slice(Math.max(0, i - 40), i));
    if (!m || !lineStart) {
      out += src[i++];
      continue;
    }
    let j = i + m[0].length;
    let depth = 1;
    while (j < src.length && depth > 0) {
      const c = src[j];
      if (c === "'" || c === '"' || c === '`') {
        j++;
        while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      } else if (c === '(') depth++;
      else if (c === ')') depth--;
      j++;
    }
    i = j;
  }
  return out;
}

export function signal(v) {
  const s = () => v;
  s.set = (n) => {
    v = n;
  };
  s.update = (fn) => {
    v = fn(v);
  };
  s.asReadonly = () => s;
  return s;
}

const injected = new Map();
export const provide = (token, value) => injected.set(token, value);

const input = (def) => signal(def);
input.required = () => signal(undefined);

const ANGULAR_CORE = {
  signal,
  computed: (fn) => () => fn(),
  inject: (token) => {
    if (!injected.has(token)) throw new Error('harness: nothing provided for ' + (token?.name ?? token));
    return injected.get(token);
  },
  input,
  output: () => ({ emit: () => undefined }),
  effect: () => ({ destroy: () => undefined }),
  untracked: (fn) => fn(),
  viewChild: () => () => undefined,
  DestroyRef: class DestroyRef {},
  ElementRef: class ElementRef {},
  Injectable: () => () => undefined,
  Component: () => () => undefined,
  ChangeDetectionStrategy: { OnPush: 0, Default: 1 },
};

/**
 * `virtual`: import specifier (as written in the app) -> object whose keys become the module's exports.
 * Specifiers listed in `only` are replaced only when imported from a file whose path ends with one of `only[spec]`.
 */
export function installTsHarness({ virtual = {}, only = {} } = {}) {
  const modules = { '@angular/core': ANGULAR_CORE, '@angular/forms': { FormsModule: class {} }, ...virtual };
  globalThis.__harnessModules = modules;
  registerHooks({
    resolve(spec, ctx, next) {
      const parent = ctx.parentURL ?? '';
      const scoped = only[spec];
      if (spec in modules && (!scoped || scoped.some((s) => parent.replace(/\\/g, '/').endsWith(s)))) {
        return { url: 'harness:' + encodeURIComponent(spec), shortCircuit: true };
      }
      if (/^\.\.?\//.test(spec) && !/\.(ts|m?js|cjs|json)$/.test(spec) && parent.endsWith('.ts')) return next(spec + '.ts', ctx);
      return next(spec, ctx);
    },
    load(url, ctx, next) {
      if (url.startsWith('harness:')) {
        const spec = decodeURIComponent(url.slice('harness:'.length));
        const names = Object.keys(modules[spec]);
        const source = `const m = globalThis.__harnessModules[${JSON.stringify(spec)}];\n` + names.map((n) => `export const ${n} = m[${JSON.stringify(n)}];`).join('\n');
        return { format: 'module', source, shortCircuit: true };
      }
      if (url.startsWith('file:') && url.endsWith('.ts')) {
        const raw = fs.readFileSync(fileURLToPath(url), 'utf8');
        if (/^\s*@[A-Za-z_]\w*\(/m.test(raw)) return { format: 'module-typescript', source: stripDecorators(raw), shortCircuit: true };
      }
      return next(url, ctx);
    },
  });
}

// Records every call; any property is a no-op function (a few return what the caller iterates).
function stubModule(name, calls, overrides = {}) {
  const target = { ...overrides };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'symbol' || k === '__esModule' || k === 'then') return undefined;
      t[k] = (...args) => {
        calls.push([name, k, args]);
        return undefined;
      };
      return t[k];
    },
  });
}

/**
 * Loads a main-process .cjs with 'electron' faked and every main/src module stubbed except `real` (paths relative to main/src).
 * `stubs`: relative path -> overrides for that stub.
 */
export function requireMain(file, { electron, real = [], stubs = {}, calls = [] }) {
  const req = createRequire(import.meta.url);
  const mainDir = path.join(ROOT, 'main', 'src');
  const keep = new Set([file, ...real].map((r) => path.join(mainDir, r)));
  const cache = new Map();
  const orig = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return electron;
    let resolved;
    try {
      resolved = Module._resolveFilename(request, parent, isMain);
    } catch {
      return orig.apply(this, arguments);
    }
    if (resolved.startsWith(mainDir) && !keep.has(resolved)) {
      const rel = path.relative(mainDir, resolved).replace(/\\/g, '/');
      if (!cache.has(rel)) cache.set(rel, stubModule(rel, calls, stubs[rel]));
      return cache.get(rel);
    }
    return orig.apply(this, arguments);
  };
  try {
    return req(path.join(mainDir, file));
  } finally {
    Module._load = orig;
  }
}

// Small collector shared by the tests: keeps going after a failure and prints a summary.
export function collector(title) {
  let errors = 0;
  let checked = 0;
  const fail = (msg) => {
    errors++;
    console.log('ERRO: ' + msg);
  };
  const ok = (cond, msg) => {
    checked++;
    if (!cond) fail(msg);
  };
  const same = (got, want, msg) => {
    checked++;
    const a = JSON.stringify(got);
    const b = JSON.stringify(want);
    if (a !== b) fail(`${msg}: ${a} != ${b}`);
  };
  const throwsNot = async (fn, msg) => {
    checked++;
    try {
      return await fn();
    } catch (err) {
      fail(`${msg}: lançou ${err?.message ?? err}`);
      return undefined;
    }
  };
  const done = () => {
    console.log(errors ? `\n${title}: ${errors} de ${checked} conferências falharam.` : `${title}: ${checked} conferências OK`);
    process.exit(errors ? 1 : 0);
  };
  return { ok, same, fail, throwsNot, done };
}
