// Usage: npm run test:temple
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, collector, installTsHarness, provide } from './fixtures/test-harness.mjs';

const bridge = { clipboard: { write: async () => true } };
class ConfigService {}
class I18n {}
class DataService {}
installTsHarness({ virtual: { '../background/bridge': { bridge }, '../background/config.service': { ConfigService }, '../i18n/i18n': { I18n }, '../background/data.service': { DataService } } });

const dir = '../renderer/src/web/vaal-temple/';
const { ok, same, done } = collector('templo');
const E = await import(dir + 'temple-engine.ts');
const T = await import(dir + 'temple-types.ts');
const { READY_LAYOUTS } = await import(dir + 'temple-layouts.ts');
const codec = await import(dir + 'temple-codec.ts');
const { TIER_NAMES } = await import(dir + 'temple-tier-names.ts');
const { roomArt, MEDALLIONS } = await import(dir + 'temple-art.ts');
const { ptBR } = await import('../renderer/src/web/i18n/pt-BR.ts').then((m) => ({ ptBR: Object.values(m)[0] }));
const { GAME_TERMS: terms } = await import('../renderer/src/web/background/game-terms.ts');

const at = (s) => 'ABCDEFGHI'.indexOf(s[0]) + 9 * (Number(s[1]) - 1);
const put = (b, s, id, mask = 15, cap = 4) => E.putRoom(b, at(s), E.tile(id, 1, mask), cap);
const build = (list) => list.split(' ').reduce((b, x) => put(b, ...x.split(':')), E.start());
const why = (list, s, id, mask = 15) => E.blockReason(build(list), at(s), id, mask)?.code ?? null;
const ALL = [...T.BUILD_ROOMS, ...T.EVOLVED_ROOMS, ...T.SPECIAL_ROOMS];

// --- Ready layouts: the game must accept every single step, on both atlas settings.
for (const goal of T.GOALS) {
  for (const cap of [3, 4]) {
    let b = E.start();
    READY_LAYOUTS[goal].forEach((s, n) => {
      const block = E.blockReason(b, s.i, s.card.id, s.card.mask);
      ok(!block, `${goal} (tier ${cap}), passo ${n + 1} em ${E.coord(s.i)}: ${block?.code}`);
      b = E.putRoom(b, s.i, s.card, cap);
    });
    ok(E.goalChecks(b, goal).every((c) => c.ok), `${goal} (tier ${cap}): objetivo incompleto`);
    ok(b.every((c) => !c || c.t <= cap), `${goal}: sala acima do tier ${cap}`);
  }
}

// --- Game rules, one reason each.
same(why('E8:path', 'E8', 'garrison'), 'taken', 'espaço ocupado');
same(why('E8:path', 'A1', 'garrison'), 'notTouching', 'longe da entrada');
same(why('E8:path', 'E7', 'generator'), null, 'Generator encosta no Path');
same(why('E8:garrison', 'E7', 'generator'), 'generatorPath', 'Generator sem Path');
same(why('E8:garrison F2:architect', 'A1', 'architect'), 'single', 'segundo Architect');
same(why('E8:garrison', 'E7', 'vault'), 'noLink', 'Vault só liga com Path');
same(why('E8:reward', 'E7', 'garrison'), 'noLink', 'nada continua a partir de uma sala especial');
same(why('E8:smithy E7:golem E6:smithy', 'E5', 'golem'), 'repeat', 'quarta da sequência');
same(why('E8:smithy E7:golem', 'E6', 'smithy'), null, 'terceira da sequência');
same(why('E8:armoury E7:alchemy', 'E6', 'armoury'), 'pair', 'par já formado');
same(E.blockReason(build('E8:garrison'), at('E7'), 'vault', 15, false), null, 'regras desligadas');
ok(build('E8:garrison E7:spymaster')[at('E8')].id === 'legion', 'Garrison ao lado de Spymaster vira Legion');
ok(build('E8:garrison E7:synth')[at('E8')].id === 'transcendent', 'Garrison ao lado de Synthflesh vira Transcendent');

// --- Snakes: rooms linked to each other without going through the entrance; the biggest is the first.
{
  const count = (b) => E.snakesOf(b).reduce((n, k) => (k ? { ...n, [k]: (n[k] ?? 0) + 1 } : n), {});
  same(count(E.start()), {}, 'templo vazio: nenhuma snake');
  same(count(build('E8:garrison')), { 1: 1 }, 'uma sala é uma snake');
  const three = build('E8:garrison F9:smithy F8:golem G8:smithy D9:smithy D8:golem');
  same(count(three), { 1: 3, 2: 2, 3: 1 }, 'três saídas, da maior para a menor');
  const of = E.snakesOf(three);
  same([of[at('F9')], of[at('D9')], of[at('E8')], of[E.ENTRANCE]], [1, 2, 3, 0], 'cada saída com a sua snake, entrada fora');
  same(count(READY_LAYOUTS.full.reduce((b, s) => E.putRoom(b, s.i, s.card, 3), E.start())), { 1: 64, 2: 4, 3: 1 }, 'templo inteiro pronto');
  same(E.snakesOf(build('E8:garrison A1:architect'))[at('A1')], 0, 'sala sem ligação fica sem snake');
  same(E.snakesOf(E.removeRoom(build('E8:path E7:path E6:garrison'), at('E7'), 4))[at('E6')], 0, 'sala solta fica sem snake');
}

// --- Edits.
const b1 = build('E8:garrison E7:commander');
same(E.removeRoom(b1, E.ENTRANCE, 4), b1, 'a entrada não sai');
ok(!E.removeRoom(b1, at('E7'), 4)[at('E7')], 'tirar sala');
const up = E.raiseRoom(b1, at('E8'), 4);
ok(up[at('E8')].t === b1[at('E8')].t + 1 && !E.canRaise(up[at('E8')], 4), 'medalhão sobe um tier, uma vez');
ok(!E.exitsFor(E.ENTRANCE).some((m) => !(m & 4)), 'a entrada nunca perde a saída de fora');
ok(E.dropTierFour(E.boardAt(READY_LAYOUTS.smith, 80, 4)).every((c) => !c || c.t < 4), 'desligar o tier IV');

// --- A whole round.
const hand = ['path', 'garrison', 'smithy'].map((id) => E.tile(id));
const plan = E.planTurn(E.start(), hand, ['lock', 'reroll'], 'full', true);
ok(plan.moves.length > 0, 'a rodada coloca cartas');
let replay = E.start();
for (const m of plan.moves) {
  const c = plan.cards[m.index];
  ok(!E.blockReason(replay, m.i, c.id, c.mask), `ordem da rodada: ${c.id} em ${E.coord(m.i)}`);
  replay = E.putRoom(replay, m.i, c, 4);
}
const left = E.spentInventory(['lock', 'reroll'], plan);
same(left.length, 2 - plan.spend.length - (plan.reroll ? 1 : 0), 'só os medalhões usados saem');
const ran = build('E8:garrison E7:commander E6:garrison');
const after = E.afterRun(ran, new Set([at('E7')]), 4);
ok(after[at('E7')]?.id === 'path' && after[at('E7')].converted, 'sala que segurava outras vira Path');
ok(E.afterRun(ran, new Set([at('E6')]), 4)[at('E6')] === null, 'sala da ponta some');
ok(E.afterRun(ran, new Set([E.ENTRANCE]), 4)[E.ENTRANCE]?.id === 'path', 'a entrada fica');

// --- Saving and sharing.
const layout = { name: '  Meu   templo ', goal: 'smith', tier4: true, board: E.boardAt(READY_LAYOUTS.smith, 80, 4) };
const back = codec.fromCode(codec.toCode(layout));
same(back?.board, layout.board, 'o código volta igual');
same([back?.name, back?.goal, back?.tier4], ['Meu templo', 'smith', true], 'nome, objetivo e tier IV');
same(codec.readBoard(codec.packBoard(after)), after, 'Path convertido volta igual');
for (const [bad, what] of [
  ['', 'vazio'],
  ['null', 'null'],
  ['{"app":"outro"}', 'outro app'],
  ['{'.repeat(30000), 'gigante'],
  [codec.toCode(layout).replace('smithy', 'castelo'), 'sala que não existe'],
])
  same(codec.fromCode(bad), null, `código ${what}`);
for (const cells of [null, 'x', ['99:path:1:15:'], ['4:path:9:15:'], ['4:path:1:16:'], ['4:path:1:15:', '4:path:1:15:'], ['76:smithy:1:15:'], ['76:path:1:1:'], ['1:architect:1:15:', '2:architect:1:15:'], [7], ['1:constructor:1:15:']])
  same(codec.readBoard(cells), null, `células ruins: ${JSON.stringify(cells)}`);
same(codec.readInventory(['lock', 'add:nada', 'add:smithy', 3]).filter((x) => x === 'lock').length, 1, 'medalhão ruim sai da lista');
same(codec.readHand(['path:5', 'nada', 'smithy']).map((c) => [c.id, c.mask]), [['path', 5], ['smithy', 15]], 'carta ruim sai da mão');

// --- Texts, names and pictures.
const need = (k) => ok(k in ptBR, `falta o texto ${k}`);
const typeText = fs.readFileSync(path.join(ROOT, 'renderer/src/web/vaal-temple/temple-types.ts'), 'utf8');
for (const [, c] of typeText.slice(typeText.indexOf('BlockCode ='), typeText.indexOf('interface Block')).matchAll(/'(\w+)'/g)) need(`temple.no.${c}`);
for (const c of ['architect', 'access', 'door', 'smithies', 'smithies3', 'generators', 'rooms', 'off', 'royal']) need(`temple.check.${c}`);
for (const id of ALL) {
  need(`temple.d.${id}`);
  ok(terms[`temple.${id}`], `falta o nome do jogo: ${id}`);
  for (const t of E.tierBonuses(id) ?? []) for (const s of Object.keys(t)) need(`temple.stat.${s}`);
  if (id !== 'path') ok(fs.existsSync(path.join(ROOT, 'renderer/public', roomArt(id))), `falta a imagem: ${id}`);
  if (E.maxTier(id) > 1) for (let t = E.minTier(id); t <= E.maxTier(id); t++) ok(TIER_NAMES[id]?.[t - 1]?.every(Boolean), `falta o nome de ${id} no tier ${t}`);
}
for (const m of Object.values(MEDALLIONS)) ok(fs.existsSync(path.join(ROOT, 'renderer/public', m.art)), `falta a imagem: ${m.name}`);

// --- The Build screen's state.
let config = { temple: { current: null, saved: [], run: null } };
provide(ConfigService, { config: () => config, loaded: () => true, update: async (fn) => ((config = fn(config)), true) });
provide(I18n, { t: (k) => k });
const { TempleNames } = await import(dir + 'temple-names.service.ts');
provide(TempleNames, { block: (b) => b.code, room: (id) => id });
const { TempleStore, SAVED_MAX } = await import(dir + 'temple.store.ts');
const s = new TempleStore();
s.brush.set('garrison');
s.pickCell(at('A1'));
same([s.toast(), s.board()[at('A1')]], ['notTouching', null], 'clicar onde não pode explica e não coloca');
s.pickCell(at('E8'));
ok(s.board()[at('E8')]?.id === 'garrison', 'clicar coloca');
s.pickCell(at('E8'));
same(s.selected(), at('E8'), 'clicar numa sala seleciona');
s.undo();
ok(!s.board()[at('E8')] && s.selected() === null, 'desfazer');
s.openReady('smith');
s.setStep(1);
same(s.board().filter(Boolean).length, 2, 'passo 1 tem a entrada e uma sala');
s.toggleTier4();
s.setStep(80);
ok(s.board().every((c) => !c || c.t <= 3), 'passo a passo respeita o tier IV desligado');
s.undo();
ok(s.tier4(), 'desfazer volta o tier IV');
ok(!s.save('   ', false), 'sem nome não salva');
ok(s.save('Um', false) && s.save('Um B', false), 'salvar');
same(config.temple.saved.map((x) => x.name), ['Um B'], 'salvar de novo atualiza o mesmo');
s.save('Dois', true);
same(config.temple.saved.map((x) => x.name), ['Dois', 'Um B'], 'salvar como novo');
s.deleteSaved(config.temple.saved[1].id);
s.runToastUndo();
same(config.temple.saved.map((x) => x.name), ['Dois', 'Um B'], 'desfazer a exclusão devolve no mesmo lugar');
// Undo after "Save as new" keeps the new file open.
s.save('Base', true);
s.openReady('rush');
s.save('A', true);
s.pickCell(at('A5'));
s.brush.set('vault');
s.pickCell(at('D8'));
s.save('B', true);
const openB = s.openId();
s.undo();
same(s.openId(), openB, 'desfazer depois de Salvar como novo não volta para o arquivo antigo');
s.openReady('rush');
s.selected.set(at('E5'));
s.pickExits(s.board()[at('E5')].mask);
ok(s.steps(), 'a mesma saída não fecha o passo a passo');
s.setGoal('smith');
s.undo();
same(s.goal(), 'rush', 'desfazer volta o objetivo');
// Undo back to another temple must not leave it tied to the file saved since.
s.clear();
s.brush.set('garrison');
s.pickCell(at('E8'));
s.openReady('rush');
s.save('Rush', true);
s.undo();
ok(s.board()[at('E8')]?.id === 'garrison' && s.openId() === null, 'desfazer até outro templo solta o arquivo salvo');
const rush = s.saved()[0];
s.openLayout(rush);
s.deleteSaved(rush.id);
s.runToastUndo();
same(s.openId(), rush.id, 'desfazer a exclusão reabre o mesmo arquivo');
config.temple.saved.unshift(null);
s.deleteSaved(s.saved()[0].id);
ok(!config.temple.saved.includes(null), 'layout estragado não impede excluir');
while (config.temple.saved.length < SAVED_MAX) s.save('x', true);
ok(!s.save('a mais', true) && config.temple.saved.length === SAVED_MAX, 'limite de layouts');
ok(!s.paste('nada') && s.paste(codec.toCode(layout)), 'colar código');

// --- My temple.
provide(TempleStore, s);
const { TempleRunStore } = await import(dir + 'temple-run.store.ts');
const r = new TempleRunStore();
same(r.phase(), 'edit', 'templo vazio começa em Ajustar salas');
r.brush.set('architect');
r.pickCell(at('C3'));
r.pickCell(at('D4'));
same(r.board().flatMap((c, i) => (c?.id === 'architect' ? [i] : [])), [at('D4')], 'o Architect muda de lugar');
r.remove(at('D4'));
r.brush.set('garrison');
r.pickCell(at('E8'));
r.endEdit();
for (let n = 0; n < 15; n++) r.addCard('commander');
same(r.hand().length, E.HAND_MAX, 'limite de cartas');
r.addMedallion('lock');
r.solve();
ok(r.solving(), 'mostra que está calculando');
await new Promise((x) => setTimeout(x, 1500));
same([r.phase(), r.solving()], ['plan', false], 'mostra a ordem');
s.openReady('smith');
const buildTiers = JSON.stringify(s.board());
r.toggleTier4();
ok(r.solving() && JSON.stringify(s.board()) === buildTiers && s.tier4(), 'Tier IV de Meu templo não mexe no Montar e refaz a ordem');
await new Promise((x) => setTimeout(x, 1500));
ok(r.shown().every((c) => !c || c.t < 4), 'ordem refeita sem tier IV');
r.placed();
same([r.phase(), r.hand().length], ['after', 0], 'depois de colocar vem a corrida');
r.pickCell(E.ENTRANCE);
same(r.lost().size, 0, 'a entrada não some');
r.pickCell(at('E7'));
r.nextTurn();
same([r.phase(), r.turn()], ['cards', 2], 'próxima rodada');
r.restart();
same([r.phase(), r.turn(), r.board().filter(Boolean).length], ['edit', 1, 1], 'começar de novo');
s.runToastUndo();
ok(r.turn() === 2 && r.board().filter(Boolean).length > 1, 'desfazer o começar de novo');
r.restart();
r.endEdit();
r.addCard('smithy');
r.solve();
await new Promise((x) => setTimeout(x, 800));
s.runToastUndo();
same([r.phase(), r.plan()], ['edit', null], 'desfazer com uma ordem na tela não deixa a ordem velha');

// --- A run closed halfway comes back with the marks.
config.temple.run = { goal: 'rush', tier4: false, cells: ['67:garrison:1:15:', '76:path:1:15:'], hand: [], inventory: [], turn: 3, after: true, lost: [67, 76, 5, 'x'] };
const again = new TempleRunStore();
again.restore();
same([again.phase(), [...again.lost()], again.turn(), again.goal(), again.tier4()], ['after', [67], 3, 'rush', false], 'rodada guardada');

done();
