// Usage: npm run test:map-history
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('.') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const h = await import('../renderer/src/web/map-check/history-view.ts');

let checked = 0;
let errors = 0;
function test(name, fn) {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
}

const MAPS = [
  { id: 'abyss', name: 'Abyss', boss: 'tor gul' },
  { id: 'augury', name: 'Augury', boss: 'uxmal' },
  { id: 'bazaar', name: 'Bazaar', boss: null },
];
const run = (mapId, level, at, secs, deaths = 0) => ({ mapId, seed: null, level, at, secs, deaths });
const RUNS = [run('abyss', 79, 1, 300), run('augury', 80, 2, 200, 1), run('abyss', 80, 3, 100, 2), run('augury', 79, 4, 0), run('gone', 79, 5, 50)];

test('tempo em minutos e segundos', () => {
  assert.equal(h.clock(65), '1:05');
  assert.equal(h.clock(0), '0:00');
  assert.equal(h.clock(59.6), '1:00', 'arredonda sem mostrar 0:60');
  assert.equal(h.clock(4210), '70:10');
});

test('imagem do Waystone pelo nível da área, sempre com um arquivo que existe', () => {
  assert.equal(h.waystoneIcon(65), 'icons/misc/Waystone_Tier_1.png');
  assert.equal(h.waystoneIcon(79), 'icons/misc/Waystone_Tier_15.png');
  assert.equal(h.waystoneIcon(84), 'icons/misc/Waystone_Tier_16.png', 'acima do último');
  assert.equal(h.waystoneIcon(0), 'icons/misc/Waystone_Tier_1.png', 'nível desconhecido');
  for (let lv = 60; lv <= 85; lv++) assert.ok(fs.existsSync(path.join('renderer/public', h.waystoneIcon(lv))), `nível ${lv}`);
});

test('só contam mapas terminados e conhecidos', () => {
  assert.deepEqual(h.finishedRuns(MAPS, RUNS).map((r) => r.at), [1, 2, 3]);
});

test('números de um conjunto de vezes', () => {
  assert.deepEqual(h.runStats(RUNS.slice(0, 3)), { count: 3, avg: 200, best: 100, deathRuns: 2, topLevel: 80 });
  assert.equal(h.runStats([]), null);
  assert.equal(h.runStats([run('a', 79, 1, 100), run('a', 79, 2, 101), run('a', 79, 3, 101)]).avg, 101, 'média arredondada');
});

test('mapas do mais feito para o menos feito; empate: o mais recente antes', () => {
  const rows = h.mapRows(MAPS, h.finishedRuns(MAPS, RUNS));
  assert.deepEqual(rows.map((r) => [r.map.id, r.count, r.avg, r.last]), [
    ['abyss', 2, 200, 3],
    ['augury', 1, 200, 2],
  ]);
  const tie = h.mapRows(MAPS, [run('abyss', 79, 1, 10), run('bazaar', 79, 2, 10)]);
  assert.deepEqual(tie.map((r) => r.map.id), ['bazaar', 'abyss']);
});

test('até cinco níveis: um quadrinho por nível, do maior para o menor', () => {
  assert.deepEqual(h.levelChips([run('a', 78, 1, 1), run('a', 80, 2, 1), run('a', 80, 3, 1)]), [
    { id: '80-80', min: 80, max: 80, count: 2 },
    { id: '78-78', min: 78, max: 78, count: 1 },
  ]);
});

test('mais de cinco níveis: agrupa de cinco em cinco, sem perder nenhum', () => {
  const runs = [65, 66, 71, 75, 79, 80, 82].map((lv, i) => run('a', lv, i, 1));
  const chips = h.levelChips(runs);
  assert.deepEqual(chips.map((c) => c.id), ['80-84', '75-79', '70-74', '65-69']);
  assert.equal(chips.reduce((n, c) => n + c.count, 0), runs.length);
});

test('filtro por nível, por morte e filtro que não existe mais', () => {
  assert.deepEqual(h.filterRuns(RUNS, '80-80').map((r) => r.at), [2, 3]);
  assert.deepEqual(h.filterRuns(RUNS, h.DEAD).map((r) => r.at), [2, 3]);
  assert.equal(h.filterRuns(RUNS, '').length, RUNS.length);
  assert.equal(h.activeFilter('80-80', RUNS), '80-80');
  assert.equal(h.activeFilter('70-70', RUNS), '');
  assert.equal(h.activeFilter(h.DEAD, [RUNS[0]]), '');
});

test('última vez contra a média', () => {
  assert.equal(h.lastVsAvg([run('a', 79, 1, 100), run('a', 79, 2, 200)]), 50);
  assert.equal(h.lastVsAvg([run('a', 79, 1, 100)]), null, 'uma vez só não tem com o que comparar');
});

test('gráfico: só as últimas vezes, com as mortes no ponto certo', () => {
  const c = h.runChart([run('a', 79, 1, 100), run('a', 79, 2, 300, 1), run('a', 79, 3, 200)]);
  assert.equal(c.points.split(' ').length, 3);
  assert.deepEqual([c.from, c.to], [1, 3]);
  assert.equal(c.deaths.length, 1);
  assert.equal(c.deaths[0].x, 50);
  assert.ok(c.deaths[0].y < 10, 'o mais demorado fica em cima');
  assert.equal(h.runChart([run('a', 79, 1, 100)]), null);
  const many = Array.from({ length: 50 }, (_, i) => run('a', 79, i, 100 + i));
  assert.deepEqual([h.runChart(many).points.split(' ').length, h.runChart(many).from], [30, 20]);
});

test('hoje, ontem e outros dias, também na virada do mês', () => {
  const now = new Date(2027, 0, 1, 0, 30).getTime();
  assert.equal(h.dayOf(new Date(2027, 0, 1, 0, 5).getTime(), now), 'today');
  assert.equal(h.dayOf(new Date(2026, 11, 31, 23, 59).getTime(), now), 'yesterday');
  assert.equal(h.dayOf(new Date(2026, 11, 30, 23, 59).getTime(), now), null);
});

test('mapas por hora contra a sessão anterior que teve mapas', () => {
  const s = (perHour, maps) => ({ perHour, maps });
  assert.equal(h.perHourDelta([s(9.1, 14), s(8.2, 9)], 0), 0.9);
  assert.equal(h.perHourDelta([s(9, 14), s(0, 0), s(10, 3)], 0), -1, 'pula a sessão sem mapas');
  assert.equal(h.perHourDelta([s(9, 14)], 0), null);
  assert.equal(h.perHourDelta([s(9, 14), s(9, 3)], 0), 0, 'mesmo ritmo não é "sem comparação"');
  assert.equal(h.perHourDelta([s(0, 0), s(8, 9)], 0), null, 'sessão que ainda não tem mapa');
});

test('dia e hora no idioma do app', () => {
  const at = new Date(2026, 11, 9, 14, 5).getTime();
  const i18n = (locale) => ({ locale: () => locale, t: (k) => k });
  assert.equal(h.dayLabel(i18n('pt-BR'), at), '09/12');
  assert.equal(h.dayLabel(i18n('en-US'), at), '12/09');
  assert.equal(h.hourLabel(i18n('pt-BR'), at), '14:05');
  assert.match(h.hourLabel(i18n('en-US'), at), /02:05\sPM/);
  assert.equal(h.dayLabel(i18n('pt-BR'), Date.now()), 'hist.today');
});

const { mergeMaps, readWorldMaps } = await import('../dataParser/import-atlas-maps.mjs');
const { maps: ATLAS, skipped: SKIPPED } = JSON.parse(fs.readFileSync('renderer/public/data/atlas-maps.json', 'utf8'));

test('áreas com o mesmo nome são um mapa só, com o id que já estava salvo', () => {
  const lua = (id, name, isMap = true) => `\nworldAreas["${id}"] = {\n\tname = "${name}",\n\tbaseName = "${name}",\n\tisMap = ${isMap},\n}`;
  const world = readWorldMaps([lua('MapMarooned', 'Sandspit'), lua('MapSandspit', 'Sandspit'), lua('MapSandspit_NoBoss', 'Sandspit'), lua('MapDocks', 'Docks'), lua('MapHideoutX', 'X'), lua('Map_HildaCampsite', 'Y'), lua('G1_1', 'Z', false)].join(''));
  assert.deepEqual(mergeMaps(world, [{ id: 'sandspit', name: 'Sandspit', boss: 'b' }, { id: 'old', name: 'Old', boss: null }], { docks: 'd' }), [
    { id: 'docks', name: 'Docks', boss: 'd' },
    { id: 'old', name: 'Old', boss: null },
    { id: 'sandspit', name: 'Sandspit', boss: 'b', aliases: ['marooned'] },
  ]);
});

test('lista de mapas sem id nem nome repetido, com os da 1.0', () => {
  const ids = ATLAS.flatMap((m) => [m.id, ...(m.aliases ?? [])]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(ATLAS.map((m) => m.name)).size, ATLAS.length);
  for (const id of ['ashlands', 'docks', 'spring_', 'uberboss_ironcitadel']) assert.ok(ids.includes(id), id);
});

// Against the installed PoB2: a new league brings maps the app would silently leave out.
const areasFile = path.join(process.env.APPDATA ?? '', 'Path of Building Community (PoE2)', 'Data', 'WorldAreas.lua');
if (fs.existsSync(areasFile)) {
  test('todo mapa do PoB2 está na lista (rodar dataParser/import-atlas-maps.mjs)', () => {
    const ids = new Set([...SKIPPED, ...ATLAS.flatMap((m) => [m.id, ...(m.aliases ?? [])])]);
    assert.deepEqual(readWorldMaps(fs.readFileSync(areasFile, 'utf8')).filter((a) => !ids.has(a.id)).map((a) => a.id), []);
  });
}

console.log(errors ? `${errors} erro(s) em ${checked} verificações` : `OK: ${checked} verificações do Histórico de mapas e das Sessões`);
process.exit(errors ? 1 : 0);
