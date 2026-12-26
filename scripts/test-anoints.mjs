// Usage: npm run test:anoints
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const lg = await import('../renderer/src/web/anoints/anoint-logic.ts');

let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

same(lg.EMOTIONS.length, 13, 'treze emoções');
same(lg.EMOTIONS[0] + '|' + lg.EMOTIONS[12], 'Ire|Contempt', 'ordem das emoções');
ok(lg.EMOTIONS.every((e) => lg.EMOTION_ITEMS[e]?.endsWith(e)), 'nome do item de cada emoção');

same(lg.recipeCost(['Ire', 'Ire', 'Ire']), 3, 'custo Ire x3');
same(lg.recipeCost(['Paranoia', 'Greed', 'Isolation']), 27 + 9 + 19683, 'custo Fast Acting Toxins');
ok(lg.recipeCost(['Ire', 'Nope', 'Ire']) === Infinity, 'emoção desconhecida');

const recipes = [
  { id: 1, name: 'Beta', stats: ['10% increased Fire Damage'], recipe: ['Guilt', 'Ire', 'Ire'] },
  { id: 2, name: 'Alpha', stats: ['10% increased Cold Damage'], recipe: ['Ire', 'Guilt', 'Ire'] },
  { id: 3, name: 'Gamma', stats: ['Minions have 10% increased Attack Speed'], recipe: ['Ire', 'Ire', 'Ire'] },
  { id: 4, name: 'Delta', stats: ['Minion Life is increased'], recipe: ['Contempt', 'Contempt', 'Contempt'] },
];
const names = (desc) => lg.sortAnoints(recipes, desc).map((r) => r.name);
same(names(false), ['Gamma', 'Alpha', 'Beta', 'Delta'], 'mais baratas, empate por nome');
same(names(true), ['Delta', 'Alpha', 'Beta', 'Gamma'], 'mais caras, empate por nome');
same(recipes[0].name, 'Beta', 'ordenar não muda a lista original');

const own = { version: '1_0', recipes };
const pob = (version, list = recipes.slice(1)) => ({ version, recipes: list });
ok(lg.newestList(own, null) === own, 'sem PoB2: lista do app');
ok(lg.newestList(own, pob('0_5')) === own, 'PoB2 antigo não troca a lista');
ok(lg.newestList(own, pob('1_0')) === own, 'mesma árvore com menos receitas: lista do app');
ok(lg.newestList(own, pob('1_0', recipes.slice())) !== own, 'mesma árvore: vale a do PoB2, que recebe antes as mudanças do jogo');
ok(lg.newestList(own, pob('1_1', [])) === own, 'árvore nova sem receitas não troca');
same(lg.newestList(own, pob('1_10')).version, '1_10', 'árvore mais nova do PoB2');
same(lg.newestList({ version: '1_9', recipes }, pob('1_10')).version, '1_10', '1_10 vem depois de 1_9');

same(lg.statWords('Damage Penetrates 15% Cold Resistance.'), ['Damage', 'Penetrates', 'Cold', 'Resistance'], 'palavras com maiúscula');
const dict = lg.buildDictionary(recipes);
ok(dict.has('Minion') && !dict.has('Minions'), '"Minions" vai para "Minion"');
same(lg.keywordOf('Minions', dict), 'Minion', 'chave de uma palavra dobrada');
same(dict.get('Damage'), 2, 'contagem no dicionário');
const f = (must = [], any = [], exclude = []) => ({ must, any, exclude });
ok(lg.matchesKeywords(recipes[2].stats, f(['Minion'])), 'obrigatória encontrada (Minion em Minions)');
ok(!lg.matchesKeywords(recipes[0].stats, f(['Cold'])), 'obrigatória ausente');
ok(lg.matchesKeywords(recipes[0].stats, f([], ['Cold', 'Fire'])), 'qualquer uma');
ok(!lg.matchesKeywords(recipes[0].stats, f([], [], ['Fire'])), 'excluída');
ok(lg.matchesKeywords(recipes[0].stats, f([], [], ['fire'])), 'palavras-chave diferenciam maiúsculas, como no Exile-UI');
same(lg.keywordFilter(['Fire'], ['Cold'], true), { must: ['Fire'], any: [], exclude: ['Cold'] }, 'Quero com Todos');
same(lg.keywordFilter(['Fire'], ['Cold'], false), { must: [], any: ['Fire'], exclude: ['Cold'] }, 'Quero com Qualquer um');
const cycle = (w, s) => lg.nextPick('Fire', w, s);
same([cycle([], []), cycle(['Fire'], []), cycle([], ['Fire'])], [{ want: ['Fire'], avoid: [] }, { want: [], avoid: ['Fire'] }, { want: [], avoid: [] }], 'cliques: quero, não quero, desmarca');
same(lg.shortEmotion('Concentrated Liquid Fear'), 'Fear', 'nome curto em inglês');
same(lg.shortEmotion('Liquid Envy'), 'Envy', 'nome curto sem prefixo');
same(lg.shortEmotion('Medo Líquido Concentrado'), 'Medo', 'nome curto em português');
same(lg.passiveImage('Art/2DArt/SkillIcons/passives/ColdDamagenode.dds'), 'icons/passives/colddamagenode.jpg', 'imagem da passiva');
same(lg.passiveImage(''), '', 'passiva sem imagem');
ok(lg.matchesText('Fast Acting Toxins', ['Damaging Ailments'], 'acting toxins'), 'busca por nome');
ok(lg.matchesText('Coração', [], 'coracao'), 'busca sem acento');
ok(!lg.matchesText('Alpha', ['Cold'], 'fire'), 'busca sem resultado');
const chips = lg.keywordChips(recipes.map((r) => r.stats), dict, lg.EMPTY_FILTER);
ok(chips.length === 0, 'palavras raras escondidas sem escolha: ' + JSON.stringify(chips));
const chips2 = lg.keywordChips(recipes.map((r) => r.stats), dict, f(['Minion']));
ok(chips2.some((c) => c.word === 'Attack Speed') || chips2.some((c) => c.word === 'Attack'), 'chips depois de escolher');
ok(!chips2.some((c) => c.word === 'Minion'), 'escolhida não volta como chip');
const chips3 = lg.keywordChips([['20% increased Critical Hit Chance', 'Critical Damage Bonus']], new Map([['Critical', 5], ['Hit', 5], ['Damage', 5]]), f(['Critical']));
ok(chips3.some((c) => c.word === 'Critical Hit') && chips3.some((c) => c.word === 'Critical Damage'), 'grupos de duas palavras: ' + JSON.stringify(chips3));
const chips4 = lg.keywordChips([['10% increased Damage', '5% increased Damage'], ['Damage']], new Map([['Damage', 3]]), lg.EMPTY_FILTER);
ok(chips4[0]?.count === 2, 'palavra conta uma vez por passiva: ' + JSON.stringify(chips4));

same(lg.anointSearch('Fast Acting Toxins'), '^(Fast.Acting.Toxins)$', 'busca no jogo');
same(lg.anointSearch('Morgana, the Storm Seer'), '^(Morgana,.the.Storm.Seer)$', 'vírgula');
same(lg.anointSearch('A+B (x)'), '^(A\\+B.\\(x\\))$', 'caracteres de regex escapados');
same(lg.anointSearch('   '), '', 'nome vazio');
same(lg.anointSearch('x'.repeat(300)), '', 'longa demais para o jogo');

const real = JSON.parse(fs.readFileSync('renderer/public/data/instills.json', 'utf8'));
ok(real.recipes.length > 900, `instills do app: ${real.recipes.length}`);
same(new Set(real.recipes.map((r) => r.id)).size, real.recipes.length, 'sem passiva repetida');
ok(real.recipes.every((r) => r.name && r.stats.length && r.recipe.length === 3 && r.recipe.every((e) => lg.emotionIndex(e) >= 0)), 'nome, efeito e três emoções conhecidas');
ok(real.recipes.every((r) => lg.anointSearch(r.name)), 'toda passiva cabe na busca do jogo');
same(new Set(real.recipes.map((r) => r.recipe.join())).size, real.recipes.length, 'cada mistura, na ordem, dá uma passiva só');
const noFile = [...new Set(real.recipes.map((r) => lg.passiveImage(r.icon)))].filter((f) => f && !fs.existsSync(path.join('renderer/public', f)));
ok(noFile.length <= 1, `imagens que faltam (rodar npx electron dataParser/build-passive-icons.cjs): ${noFile.join(', ')}`);
const asc = lg.sortAnoints(real.recipes, false);
ok(asc.every((r, i) => !i || lg.recipeCost(asc[i - 1].recipe) <= lg.recipeCost(r.recipe)), 'crescente de verdade');
const realDict = lg.buildDictionary(real.recipes);
ok(realDict.size > 100 && realDict.has('Damage'), `dicionário real: ${realDict.size}`);
const chipsReal = lg.keywordChips(asc.map((r) => r.stats), realDict, lg.EMPTY_FILTER);
ok(chipsReal.length > 20 && chipsReal[0].count >= chipsReal[chipsReal.length - 1].count, 'chips reais ordenados');

// The app's list against the player's PoB2 (skipped when it is not installed).
const treeRoot = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Path of Building Community (PoE2)', 'TreeData');
const versions = fs.existsSync(treeRoot) ? fs.readdirSync(treeRoot).filter((d) => /^\d+_\d+$/.test(d) && fs.existsSync(path.join(treeRoot, d, 'tree.json'))) : [];
versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
if (versions[0] === real.version) {
  const tree = JSON.parse(fs.readFileSync(path.join(treeRoot, versions[0], 'tree.json'), 'utf8'));
  const line = (name, recipe) => name + ':' + recipe.join();
  const now = Object.values(tree.nodes)
    .filter((n) => Array.isArray(n.recipe) && n.recipe.length === 3)
    .map((n) => line(n.name, n.recipe));
  const app = real.recipes.map((r) => line(r.name, r.recipe));
  // An older PoB2 with the same tree number has fewer recipes: only a newer one asks for a new list.
  if (now.length < app.length) console.log(`PoB2 instalado é mais antigo que a lista do app (${now.length} de ${app.length} receitas).`);
  else same(app.sort(), now.sort(), 'lista do app igual ao PoB2 (rodar npm run instills:data)');
  console.log(`PoB2 ${versions[0]}: ${now.length} receitas, ${realDict.size} palavras-chave`);
} else console.log('PoB2 desta árvore não instalado: só a lista do app.');

console.log(`${checked} verificações, ${errors} erro(s)`);
process.exit(errors ? 1 : 0);
