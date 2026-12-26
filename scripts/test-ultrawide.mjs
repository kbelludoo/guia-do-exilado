// Usage: npm run test:ultrawide
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';

registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const require = createRequire(import.meta.url);
const uw = require('../main/src/windowing/ultrawide.cjs');
const { parseLine } = require('../main/src/host-files/log-watcher.cjs');
const { sanitizeConfig } = require('../main/src/app/security.cjs');
const { layoutTab } = await import('../renderer/src/web/stash-prices/stash-layout.ts');

const r = (x, y, width, height) => ({ x, y, width, height });

// The centred 16:9 rectangle.
assert.deepEqual(uw.uiRect(r(0, 0, 3440, 1440), 'auto'), r(440, 0, 2560, 1440), '21:9 (3440x1440)');
assert.deepEqual(uw.uiRect(r(0, 0, 5120, 1440), 'auto'), r(1280, 0, 2560, 1440), '32:9 (5120x1440)');
assert.deepEqual(uw.uiRect(r(100, 50, 2560, 1080), 'auto'), r(420, 50, 1920, 1080), 'janela fora da origem (2560x1080)');
assert.deepEqual(uw.uiRect(r(0, 0, 1920, 1080), 'auto'), r(0, 0, 1920, 1080), '16:9 fica igual');
assert.deepEqual(uw.uiRect(r(0, 0, 1920, 1200), 'always'), r(0, 0, 1920, 1200), '16:10 nunca alarga');
assert.deepEqual(uw.uiRect(r(0, 0, 1940, 1080), 'auto'), r(0, 0, 1940, 1080), 'automático ignora borda pequena');
assert.deepEqual(uw.uiRect(r(0, 0, 1940, 1080), 'always'), r(10, 0, 1920, 1080), 'sempre: qualquer sobra');
assert.deepEqual(uw.uiRect(r(0, 0, 3440, 1440), 'never'), r(0, 0, 3440, 1440), 'nunca');
assert.equal(uw.uiRect(null, 'auto'), null, 'sem janela do jogo');
// Work area: the screen decides, the taskbar only trims.
const fhd = r(0, 0, 1920, 1080);
assert.notDeepEqual(uw.uiRect(r(0, 0, 1920, 1020), 'auto'), r(0, 0, 1920, 1020), 'barra alta faria 16:9 parecer largo');
assert.deepEqual(uw.uiRectIn(fhd, r(0, 0, 1920, 1020), 'auto'), r(0, 0, 1920, 1020), '16:9 com barra embaixo fica igual');
assert.deepEqual(uw.uiRectIn(fhd, r(0, 0, 1920, 1040), 'always'), r(0, 0, 1920, 1040), '16:9 com barra, modo sempre');
assert.deepEqual(uw.uiRectIn(r(0, 0, 3440, 1440), r(0, 0, 3440, 1400), 'auto'), r(440, 0, 2560, 1400), '21:9 com barra embaixo');
assert.deepEqual(uw.uiRectIn(r(0, 0, 3440, 1440), r(500, 0, 2940, 1440), 'auto'), r(500, 0, 2500, 1440), '21:9 com barra larga do lado');
assert.deepEqual(uw.uiRectIn(r(0, 0, 3440, 1440), r(0, 0, 3440, 1400), 'never'), r(0, 0, 3440, 1400), 'nunca: área útil inteira');

assert.equal(uw.sideBand(3440, 1440, 'auto'), 440, 'faixa lateral 21:9');
assert.equal(uw.sideBand(1920, 1080, 'auto'), 0, 'sem faixa em 16:9');

assert.equal(uw.ultrawideMode({ display: { ultrawide: 'never' } }), 'never', 'modo salvo');
assert.equal(uw.ultrawideMode({ display: { ultrawide: 'x' } }), 'auto', 'modo inválido');
assert.equal(uw.ultrawideMode(null), 'auto', 'sem config');

// F7: the stash panel moves right by the side band.
const tab = { box: 20, gap: [1, 160], types: [], buttons: [], slots: [{ x: 49, y: 204, w: 1, h: 1, name: 'a', ninjaId: 'a' }] };
const plain = layoutTab(tab, 1440).slots[0];
const wide = layoutTab(tab, 1440, { offsetX: uw.sideBand(3440, 1440, 'auto') }).slots[0];
assert.equal(wide.x - plain.x, 440, 'baú deslocado pela faixa');
assert.equal(wide.y, plain.y, 'altura igual');

// Config from the page: only the three modes.
assert.equal(sanitizeConfig({ display: { ultrawide: 'always' } }, {}).display.ultrawide, 'always', 'modo válido passa');
assert.equal(sanitizeConfig({ display: { ultrawide: '<x>' } }, {}).display.ultrawide, 'auto', 'modo inválido volta ao automático');
assert.equal(sanitizeConfig({ display: 'x' }, {}).display.ultrawide, 'auto', 'bloco inválido');

// Client.txt: the area finished loading.
const L = (s) => `2026/04/26 09:39:04 1785888296 7fbd122e [INFO Client 443804] [SCENE] Set Source [${s}]`;
assert.deepEqual(parseLine(L('Clearfell')), { type: 'scene', name: 'Clearfell', time: '2026/04/26 09:39:04' }, 'área carregada');
assert.equal(parseLine(L('(null)')), null, '(null) ignorado');
assert.equal(parseLine(L('(unknown)')), null, '(unknown) ignorado');
assert.equal(parseLine('2026/04/26 09:39:04 1 a [INFO Client 1] : #Ze: [SCENE] Set Source [X]'), null, 'chat não conta');

console.log('ultrawide: ok');
