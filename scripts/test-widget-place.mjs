// Usage: npm run test:widget-place
// Alarm and note capsules: where the window goes as it grows, the ring and the line of a closed note.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const load = (f) => import(pathToFileURL(path.join(root, 'renderer/src/web', f)).href);
const { anchorFrom, boundsFrom, clampRect, keepUnder, readAnchor, cleanSize, maxHeight, drawnPart, fitDrawn, emptyAbove } = createRequire(import.meta.url)('../main/src/windowing/widget-place.cjs');
const { progressArc } = await load('ui/progress-arc.ts');
const { noteLine } = await load('notes/note-line.ts');
const { CAMPAIGN_ACTS } = await load('leveling/campaign-acts.ts');

const fhd = { x: 0, y: 0, width: 1920, height: 1080 };
const second = { x: 1920, y: 0, width: 2560, height: 1440 };
const closed = { width: 137, height: 47 };
const open = { width: 272, height: 47 };

const left = anchorFrom({ x: 40, y: 180, ...closed }, fhd);
assert.deepEqual(left, { x: 40, y: 180, right: false }, 'lado esquerdo: a borda esquerda fica parada');
assert.deepEqual(boundsFrom(left, open), { x: 40, y: 180, ...open }, 'lado esquerdo: abre para a direita');

const right = anchorFrom({ x: 1743, y: 90, ...closed }, fhd);
assert.deepEqual(right, { x: 1880, y: 90, right: true }, 'lado direito: a borda direita fica parada');
assert.deepEqual(boundsFrom(right, open), { x: 1608, y: 90, ...open }, 'lado direito: abre para a esquerda');
assert.deepEqual(boundsFrom(right, closed), { x: 1743, y: 90, ...closed }, 'fecha no mesmo lugar');
assert.equal(anchorFrom({ x: 2000, y: 0, ...closed }, second).right, false, 'segundo monitor: o lado é o dele');

assert.deepEqual(readAnchor({ x: 1660, y: 63 }, 237, () => fhd), { x: 1897, y: 63, right: true }, 'posição antiga à direita');
assert.deepEqual(readAnchor({ x: 17, y: 98 }, 230, () => fhd), { x: 17, y: 98, right: false }, 'posição antiga à esquerda');
assert.deepEqual(readAnchor({ x: 1880, y: 90, right: true }, 237, () => fhd), { x: 1880, y: 90, right: true }, 'posição nova volta igual');
for (const bad of [null, undefined, {}, { x: 'a', y: 1 }, { x: NaN, y: 2 }]) assert.equal(readAnchor(bad, 237, () => fhd), null, 'posição inválida');

assert.deepEqual(cleanSize('x', undefined), { width: 160, height: 58 }, 'tamanho inválido');
assert.deepEqual(cleanSize(5000, 1), { width: 700, height: 40 }, 'tamanho dentro do limite');

assert.equal(maxHeight(fhd, 0.906), 900, 'nota a 100%: o limite de sempre');
assert.equal(Math.ceil(maxHeight(fhd, 1.81) * 1.81) <= fhd.height, true, 'nota a 200%: cabe na tela');
assert.equal(maxHeight(second, 1.81), 795, 'nota em um monitor mais alto');

assert.equal(progressArc(0).tip, null, 'anel vazio sem ponta');
assert.equal(progressArc(1).tip, null, 'anel cheio sem ponta');
assert.deepEqual(progressArc(0.25).tip, { x: 95, y: 50 }, 'um quarto para na direita');
assert.equal(progressArc(NaN).dash, progressArc(0).dash, 'valor inválido = vazio');
assert.equal(progressArc(3).dash, progressArc(1).dash, 'nunca passa da volta');

const t = (text, done) => ({ text, done });
assert.deepEqual(noteLine({ text: 'x', tasks: [t('a', true), t('b', false)] }), { text: 'b', done: false }, 'próxima tarefa');
assert.deepEqual(noteLine({ text: 'x', tasks: [t('a', true)] }), { text: '', done: true }, 'tudo feito');
assert.deepEqual(noteLine({ text: '\n  oi \nresto', tasks: [] }), { text: 'oi', done: false }, 'só texto: primeira linha com conteúdo');
assert.deepEqual(noteLine({ text: '', tasks: [] }), { text: '', done: false }, 'nota vazia');

for (let act = 1; act <= CAMPAIGN_ACTS; act++) assert.ok(fs.statSync(path.join(root, `renderer/public/art/medal/act-${act}.webp`)).size > 3000, `imagem do medalhão do ato ${act}`);
const off = clampRect({ x: 5000, y: -40, width: 200, height: 60 }, fhd);
assert.deepEqual([off.x, off.y], [fhd.x + fhd.width - 200, fhd.y], 'fora da tela volta para a borda');
assert.equal(clampRect({ x: 0, y: 0, width: 200, height: 9000 }, fhd).y, fhd.y, 'mais alta que a tela: começa no topo');
const held = keepUnder({ x: 100, y: 100, right: false }, { width: 150, height: 50 }, { x: 380, y: 300 });
const under = boundsFrom(held, { width: 150, height: 50 });
assert.ok(380 >= under.x && 380 < under.x + 150 && 300 >= under.y && 300 < under.y + 50, 'fechou ao arrastar: continua embaixo do mouse');
assert.deepEqual(keepUnder({ x: 100, y: 100, right: true }, { width: 50, height: 50 }, { x: 80, y: 120 }), { x: 100, y: 100, right: true }, 'mouse já dentro: não mexe');

// HUD: 390 px window, the panel sticks to its bottom.
const rects = (panelTop) => [{ x: 10, y: panelTop + 9 }, { x: 380, y: panelTop + 10 }];
assert.equal(emptyAbove([]), null, 'HUD sem botões ainda: não mexe');
assert.equal(emptyAbove(rects(300)), 299, 'HUD: parte vazia acima do painel');
assert.equal(emptyAbove([{ x: 0, y: 4 }]), 0, 'HUD: painel do tamanho da janela');
assert.equal(fitDrawn(-260, 390, 270, fhd), -260, 'HUD no alto, etapa curta: fica onde o jogador pôs');
assert.equal(fitDrawn(-260, 390, 140, fhd), -140, 'HUD no alto, etapa longa: desce até caber');
assert.equal(fitDrawn(900, 390, 270, fhd), 690, 'HUD embaixo: não passa da borda');
assert.deepEqual(drawnPart({ x: 5, y: -260, width: 400, height: 390 }, 265), { x: 5, y: 5, width: 400, height: 125 }, 'HUD no alto com um monitor acima: vale o que está desenhado');
assert.equal(fitDrawn(-300, 390, 100, second), -100, 'HUD no segundo monitor');

{
  const { installQuitGuard } = createRequire(import.meta.url)('../main/src/app/quit-guard.cjs');
  const app = new EventEmitter();
  let quitting = false;
  installQuitGuard(app, () => quitting);
  const fakeWin = () => ({ gone: false, isDestroyed() { return this.gone; }, destroy() { this.gone = true; } });
  const tick = () => new Promise((r) => setImmediate(r));
  const before = fakeWin();
  app.emit('browser-window-created', {}, before);
  await tick();
  assert.equal(before.gone, false, 'app aberto: a janela fica');
  quitting = true;
  const late = fakeWin();
  app.emit('browser-window-created', {}, late);
  assert.equal(late.gone, false, 'quem criou ainda termina de usar');
  await tick();
  assert.equal(late.gone, true, 'saindo: a janela nova não segura o app');
}

console.log('cápsulas e medalhão OK');
