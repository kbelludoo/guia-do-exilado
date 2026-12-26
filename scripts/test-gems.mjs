// Usage: npm run test:gems
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const gl = await import('../renderer/src/web/gems/gem-logic.ts');
const require = createRequire(import.meta.url);
const { routeItem } = require('../main/src/app/item-route.cjs');
const { parseBuildData } = require('../main/src/pob/pob-build-data.cjs');
const { parseGemsLua } = require('../main/src/pob/pob2-data.cjs');

const root = path.resolve(import.meta.dirname, '..');
let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

const ptByEn = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/gem-names-pt.json'), 'utf8')).gems;
const reverse = gl.reverseNames(ptByEn);
const build = parseBuildData(fs.readFileSync(path.join(root, 'scripts/fixtures/pob2-build-sintetica.xml'), 'utf8'));
const sets = build.skillSets;

// If one changes, the data import changed: look at it before fixing the test.
same(ptByEn['Ice Shot'], 'Disparo de Gelo', 'nome pt: Ice Shot');
same(ptByEn['Rapid Attacks II'], 'Ataques Rápidos II', 'nome pt: Rapid Attacks II');
same(ptByEn["Garukhan's Resolve"], 'Determinação de Garukhan', 'nome pt com apóstrofo');
ok(Object.keys(ptByEn).length > 900, 'lista de nomes pt tem as gemas');
ok(!Object.keys(ptByEn).some((n) => n.startsWith('[')), 'sem gemas [DNT] na lista');

same(gl.normName('  Garukhan’s   Resolve '), "garukhan's resolve", 'normaliza aspas e espaços');
same(gl.stripTier('Rapid Attacks II'), 'Rapid Attacks', 'tira o nível do reforço');
same(gl.stripTier('Herald of Ice'), 'Herald of Ice', 'nome sem nível fica igual');
same(gl.matchRank('Ice Shot', 'ice shot'), 3, 'mesmo nome');
same(gl.matchRank('Nova Projectiles I', 'Nova Projectiles'), 2, 'mesmo reforço, outro nível');
same(gl.matchRank('Rapid Attacks II', 'Rapid Attacks III'), 2, 'reforço em outro nível');
same(gl.matchRank('Ice Shot', 'Ice Shot of Penetration'), 1, 'X of Y');
same(gl.matchRank('Herald', 'Herald of Ice'), 1, 'X of Y só pelo começo');
same(gl.matchRank('Ice Shot', 'Ice Strike'), 0, 'outra gema');
same(gl.matchRank('', 'Ice Shot'), 0, 'nome vazio');

const fixture = fs.readFileSync(path.join(root, 'scripts/fixtures/itens-gemas-emocoes-reliquias.txt'), 'utf8');
const items = fixture
  .split(/^=====\s*$/m)
  .map((b) => b.trim())
  .filter(Boolean)
  .map(routeItem);
const gems = items.filter((i) => i.kind === 'gem');
const uncut = items.filter((i) => i.kind === 'uncutGem');
same(
  gems.map((g) => [g.name, g.support]),
  [
    ['Ball Lightning', false],
    ['Shock Conduction', true],
  ],
  'gemas copiadas do jogo',
);
same(
  uncut.map((u) => [u.lang, u.type, u.level]),
  [
    ['en', 'spirit', 18],
    ['en', 'skill', 17],
    ['en', 'support', 5],
    ['pt', 'support', 5],
    ['pt', 'skill', 1],
    ['pt', 'spirit', 12],
  ],
  'gemas brutas copiadas do jogo (inglês e português)',
);
same(gl.copiedToEnglish('Ball Lightning', 'en', reverse), ['Ball Lightning'], 'cliente em inglês');
same(gl.copiedToEnglish(ptByEn['Ball Lightning'], 'pt', reverse), ['Ball Lightning'], 'cliente em português: nome oficial');
same(gl.copiedToEnglish('disparo de gelo', 'pt', reverse), ['Ice Shot'], 'cliente em português: sem diferenciar maiúsculas');
same(gl.copiedToEnglish('Ataques Rápidos II', 'pt', reverse), ['Rapid Attacks II'], 'cliente em português: reforço com nível');
same(gl.copiedToEnglish('Gema Desconhecida', 'pt', reverse), ['Gema Desconhecida'], 'nome desconhecido fica como veio');
same(gl.copiedToEnglish('', 'en', reverse), [], 'nome vazio');
ok((reverse.get(gl.normName(ptByEn.Despair)) ?? []).length >= 1, 'nome pt repetido guarda os nomes em inglês');

same(sets.map((s) => s.active), [false, true, false], 'conjunto ativo da build');
const ice = gl.findGem(sets, ['Ice Shot']);
same([ice.rank, ice.hits], [3, [{ set: 0, group: 0, gem: 0 }]], 'acha Disparo de Gelo no conjunto 1');
same(gl.initialSet(sets, ice.hits), 0, 'abre no conjunto que tem a gema');
const rapid = gl.findGem(sets, gl.copiedToEnglish('Ataques Rápidos III', 'pt', reverse));
same([rapid.rank, rapid.hits], [2, [{ set: 1, group: 0, gem: 2 }]], 'reforço em outro nível acha o da build');
const tornado = gl.findGem(sets, ['Tornado Shot']);
same(gl.initialSet(sets, tornado.hits), 1, 'gema no conjunto ativo: abre nele');
const none = gl.findGem(sets, ['Ball Lightning']);
same([none.rank, none.hits.length, gl.initialSet(sets, none.hits)], [0, 0, 1], 'gema fora da build: conjunto ativo');
same([gl.stepSet(3, 0, -1), gl.stepSet(3, 2, 1), gl.stepSet(3, 1, 1), gl.stepSet(0, 0, 1)], [2, 0, 2, 0], 'Q/E dão a volta');
const tiers = [{ id: 1, title: '', active: true, groups: [{ label: '', enabled: true, slot: '', source: '', gems: [{ name: 'Rapid Attacks I', support: true, enabled: true, level: 1 }, { name: 'Rapid Attacks II', support: true, enabled: true, level: 1 }] }] }];
same(gl.findGem(tiers, ['Rapid Attacks II']).hits, [{ set: 0, group: 0, gem: 1 }], 'nome exato vence outro nível');

const info = {
  'Ice Shot': { support: false, color: 'green', tags: ['attack', 'projectile'] },
  'Tornado Shot': { support: false, color: 'green', tags: ['attack'] },
  'Herald of Ice': { support: false, color: 'green', tags: ['buff', 'persistent', 'herald'] },
  Fork: { support: true, color: 'green', tags: ['support'] },
};
const infoOf = (n) => info[n] ?? null;
same(gl.gemTypeOf({ name: 'Ice Shot', support: false }, info['Ice Shot']), 'skill', 'gema de habilidade');
same(gl.gemTypeOf({ name: 'Herald of Ice', support: false }, info['Herald of Ice']), 'spirit', 'gema espiritual (persistente)');
same(gl.gemTypeOf({ name: 'Fork', support: true }, null), 'support', 'reforço pelo arquivo da build');
same(gl.gemTypeOf({ name: 'Unknown', support: false }, null), 'skill', 'sem dados do PoB2: habilidade');

const withSpirit = {
  id: 9,
  title: '',
  active: true,
  groups: [
    ...sets[1].groups,
    { label: 'Aura', enabled: true, slot: '', source: '', gems: [{ name: 'Herald of Ice', support: false, enabled: true, level: 18 }] },
  ],
};
same(gl.cutGroups(withSpirit, 'skill', infoOf).map((g) => g.index), [0], 'brutas de habilidade: grupos com habilidade (item de fora não entra)');
same(gl.cutGroups(withSpirit, 'support', infoOf).map((g) => g.index), [0], 'brutas de reforço: grupos com reforço');
same(gl.cutGroups(withSpirit, 'spirit', infoOf).map((g) => g.index), [2], 'brutas espirituais: grupos persistentes');
same(gl.cutGroups(undefined, 'skill', infoOf), [], 'sem conjunto');
same(gl.gemsOfType(withSpirit.groups, 'support', infoOf), ["Garukhan's Resolve", 'Rapid Attacks II'], 'todos os reforços da build');
same(gl.gemsOfType([...withSpirit.groups, ...withSpirit.groups], 'skill', infoOf), ['Tornado Shot'], 'sem repetir');
same(gl.groupGemNames(sets[0].groups[0]), ['Ice Shot', 'Fork'], 'gemas do grupo');

const gemsLua = path.join(process.env.APPDATA || '', 'Path of Building Community (PoE2)', 'Data', 'Gems.lua');
if (fs.existsSync(gemsLua)) {
  const real = parseGemsLua(fs.readFileSync(gemsLua, 'utf8').replace(/\r\n?/g, '\n'));
  const typeOf = (n) => gl.gemTypeOf({ name: n, support: false }, real[n]);
  same(['Herald of Ice', 'Raging Spirits', 'Cast on Critical', 'Archmage', 'Skeletal Warrior', 'Blink'].map(typeOf), Array(6).fill('spirit'), 'PoB2: gemas espirituais');
  same(['Ice Shot', 'Arc', 'Ball Lightning', 'Tornado Shot'].map(typeOf), Array(4).fill('skill'), 'PoB2: gemas de habilidade');
  same(typeOf('Shock Conduction I'), 'support', 'PoB2: reforço');
} else console.log('(PoB2 não instalado: parte com o Gems.lua real pulada)');

same(gl.gameGemName('Ice Shot', 'en', ptByEn), 'Ice Shot', 'jogo em inglês');
same(gl.gameGemName('Ice Shot', 'pt', ptByEn), 'Disparo de Gelo', 'jogo em português');
same(gl.gameGemName('Unknown Gem', 'pt', ptByEn), 'Unknown Gem', 'sem nome pt: inglês');
same(gl.gameGemName('Fork IV', 'pt', ptByEn), ptByEn.Fork + ' IV', 'nível que falta: nome base + nível');

same(gl.searchTerm("Garukhan's Resolve"), "garukhan's.resolve", 'termo com apóstrofo');
same(gl.searchTerm('Spectre: {0}'), 'spectre:.\\{0\\}', 'termo escapado');
same(gl.buildSearches(['Ice Shot']).searches, ['^ice.shot$'], 'uma gema');
same(gl.buildSearches(['Ice Shot', 'Fork', 'ice shot']).searches, ['^(ice.shot|fork)$'], 'grupo sem repetir');
same(gl.buildSearches(['Disparo de Gelo', 'Ataques Rápidos II']).searches, ['^(disparo.de.gelo|ataques.rápidos.ii)$'], 'nomes em português');
same(gl.buildSearches([]), { searches: [], split: false, tooLong: false }, 'nada para buscar');
const many = Object.keys(ptByEn).slice(0, 80);
const big = gl.buildSearches(many);
ok(big.split && big.searches.length > 1, 'busca grande é dividida');
ok(big.searches.every((s) => s.length <= gl.SEARCH_LIMIT), 'cada parte cabe no limite do jogo');
same(
  big.searches.flatMap((s) => s.replace(/^\^\(?|\)?\$$/g, '').split('|')),
  [...new Set(many.map(gl.searchTerm))],
  'as partes juntas têm todas as gemas, na ordem',
);
const exact = gl.buildSearches(['a'.repeat(123), 'b'.repeat(122)]);
same([exact.searches.length, exact.searches[0].length], [1, 250], 'cabe exatamente no limite');
same(gl.buildSearches(['a'.repeat(123), 'b'.repeat(123)]).searches.length, 2, 'passou de 250: duas buscas');
same(gl.buildSearches(['a'.repeat(249)]), { searches: [], split: false, tooLong: true }, 'nome sozinho acima do limite: avisa, sem busca');
same(gl.buildSearches(['Fork', 'a'.repeat(249)]), { searches: ['^fork$'], split: false, tooLong: true }, 'nome grande fica fora, o resto busca');
same(gl.buildSearches(['a'.repeat(248)]).tooLong, false, 'nome de 248 cabe (250 com ^ e $)');

// Chain of gems: up to five supports stay in one row.
const chain = await import('../renderer/src/web/gems/gem-chain-rows.ts');
const sizes = (n) => chain.chainRows(Array.from({ length: n }, (_, i) => i)).map((r) => r.length);
same([0, 1, 5, 6, 7, 11].map(sizes), [[], [1], [5], [3, 3], [4, 3], [4, 4, 3]], 'linhas da corrente');
same(chain.hyphenateToFit(['Pierce II', 'Cold Penetration', 'Chain II', 'Ice Bite I', 'Elemental Focus'], 'Ice Shot'), ['Pierce II', 'Cold Penetration', 'Chain II', 'Ice Bite I', 'Elemental Focus'], 'nomes que cabem ficam inteiros');
const tight = ['Electromagnetism', 'Overabundance I', 'Haemocrystals', 'Bombardment', 'Pierce I'];
const cut = chain.hyphenateToFit(tight, 'Ice Shot');
same(cut.map((n) => n.replaceAll('\u00ad', '')), tight, 'o hífen não muda o nome');
ok(cut[0].includes('\u00ad'), 'a palavra mais comprida é a primeira a dividir');
same(chain.hyphenateToFit(['Sangramento I', 'Pierce II'], 'Ice Shot', chain.ROOMY_FIT), ['Sangramento I', 'Pierce II'], 'linha folgada não divide o que cabe');
const dashed = chain.hyphenateToFit(['Ataque-surpresa', 'Electromagnetism', 'Haemocrystals', 'Overabundance'], 'Ice Shot');
ok(!/-\u00ad|\u00ad-/.test(dashed[0]), 'sem dois hifens juntos');

console.log(errors ? `\n${errors} erro(s) em ${checked} checagens` : `ok: ${checked} checagens`);
process.exit(errors ? 1 : 0);
