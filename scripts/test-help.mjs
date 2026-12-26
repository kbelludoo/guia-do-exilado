// Usage: npm run test:help
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension (also from the parent folder).
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !/\.[cm]?[jt]s$/.test(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const web = '../renderer/src/web/';
const tx = await import(web + 'help/help-text.ts');
const hk = await import(web + 'ui/hotkey-state.ts');
const { HELP_PT } = await import(web + 'help/help-content.pt.ts');
const { HELP_EN } = await import(web + 'help/help-content.en.ts');
const { HOTKEY_COLUMNS, GAME_HOTKEYS, LISTED_HOTKEYS, TOP_HOTKEYS, hasConflict, refusedKey, SETTINGS_KEY_ROUTE } = await import(web + 'help/help-hotkeys.ts');
const { FIX_FLOWS, FIX_NODES, flowTextKeys } = await import(web + 'help/help-fix.ts');
const swap = await import(web + 'ui/hotkey-swap.ts');

const root = path.resolve(import.meta.dirname, '..');
let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

// Inline markup.
same(tx.helpSegments('Use **F6** now'), [{ t: 'Use ', kind: 'text' }, { t: 'F6', kind: 'b' }, { t: ' now', kind: 'text' }], 'negrito');
same(tx.helpSegments('Press [[k:Ctrl+F]] then [[hk:regexMenu]].'), [
  { t: 'Press ', kind: 'text' },
  { t: 'Ctrl+F', kind: 'key' },
  { t: ' then ', kind: 'text' },
  { t: 'regexMenu', kind: 'hk' },
  { t: '.', kind: 'text' },
], 'teclas fixas e do jogador');
same(tx.helpSegments(''), [], 'texto vazio');
same(tx.plain('**A** [[k:Esc]] [[hk:omnikey]]', (id) => id.toUpperCase()), 'A Esc OMNIKEY', 'texto puro para a pesquisa');
same(tx.blockText({ t: 'goto', label: 'X', route: '/x' }), '', 'botão não entra na pesquisa');

// Key state follows the feature switches.
const cfg = {
  hotkeys: { omnikey: 'Capslock', priceCheck: 'Ctrl+D', zoneLayouts: '', next: 'F2' },
  itemInfo: { enabled: true, omnikey: true },
  price: { enabled: false },
  layouts: { enabled: true },
};
same(hk.hotkeyState(cfg, 'omnikey'), { keys: 'Caps Lock', state: 'on' }, 'Caps Lock com nome bonito');
same(hk.hotkeyState(cfg, 'priceCheck').state, 'off', 'preço desligado');
same(hk.hotkeyState(cfg, 'zoneLayouts').state, 'unset', 'tecla vazia');
same(hk.hotkeyState(cfg, 'next'), { keys: 'F2', state: 'on' }, 'tecla comum');
same(hk.hotkeyState({ ...cfg, itemInfo: { enabled: true, omnikey: false } }, 'omnikey').state, 'off', 'omnikey desligada');

// Content: both languages match and every reference exists.
const cfgSrc = fs.readFileSync(path.join(root, 'renderer/src/web/background/config.service.ts'), 'utf8');
const hotkeyIds = new Set([...cfgSrc.match(/hotkeys: \{([^}]*)\}/)[1].matchAll(/(\w+):/g)].map((m) => m[1]));
const routesSrc = fs.readFileSync(path.join(root, 'renderer/src/web/app.routes.ts'), 'utf8');
const routes = new Set([...routesSrc.matchAll(/path: '([\w-]+)'/g)].map((m) => m[1]));
const icons = fs.readFileSync(path.join(root, 'renderer/src/web/ui/icon.component.ts'), 'utf8');
const demos = ['status', 'hud', 'f6', 'filter', 'upgrader', 'macros'];

same(HELP_PT.map((s) => s.id), HELP_EN.map((s) => s.id), 'mesmas seções e ordem nos dois idiomas');
for (const [lang, list] of [['pt', HELP_PT], ['en', HELP_EN]]) {
  ok(new Set(list.map((s) => s.id)).size === list.length, `${lang}: id repetido`);
  for (const s of list) {
    const other = (lang === 'pt' ? HELP_EN : HELP_PT).find((x) => x.id === s.id);
    same(s.blocks.map((b) => b.t), other?.blocks.map((b) => b.t), `${lang}/${s.id}: blocos diferentes entre os idiomas`);
    ok(icons.includes(`${s.icon}:`) || icons.includes(`'${s.icon}'`), `${lang}/${s.id}: ícone ${s.icon} não existe`);
    const texts = [s.title, s.intro, ...s.blocks.map(tx.blockText)];
    for (const b of s.blocks) {
      if (b.t === 'goto') ok(routes.has(b.route.slice(1).split('?')[0]), `${lang}/${s.id}: rota ${b.route} não existe`);
      if (b.t === 'demo') ok(demos.includes(b.demo), `${lang}/${s.id}: demo ${b.demo}`);
      if (b.t === 'keys') for (const r of b.rows) ok(r.hk ? hotkeyIds.has(r.hk) : !!r.key, `${lang}/${s.id}: linha de tecla sem tecla`);
    }
    for (const t of texts) {
      ok((t.match(/\*\*/g) ?? []).length % 2 === 0, `${lang}/${s.id}: negrito sem fechar em "${t.slice(0, 50)}"`);
      ok((t.match(/\[\[/g) ?? []).length === (t.match(/\]\]/g) ?? []).length, `${lang}/${s.id}: [[ ]] sem fechar`);
      for (const m of t.matchAll(/\[\[hk:([^\]]+)\]\]/g)) ok(hotkeyIds.has(m[1]), `${lang}/${s.id}: atalho ${m[1]} não existe`);
    }
  }
}

// Start page: every key of the config shows once, and its short name exists in both languages.
const dict = (f) => new Set([...fs.readFileSync(path.join(root, 'renderer/src/web/i18n', f), 'utf8').matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]));
const pt = dict('pt-BR.ts');
const en = dict('en.ts');
const both = (k, msg) => ok(pt.has(k) && en.has(k), `${msg}: falta ${k} em ${pt.has(k) ? 'inglês' : 'português'}`);
const groups = HOTKEY_COLUMNS.flat();
const listed = [...TOP_HOTKEYS, ...groups.flatMap((g) => g.rows.flatMap((r) => r.keys))];
// The rewards reading is chosen in Settings only.
same([...listed, 'rewardsScan'].sort(), [...hotkeyIds].sort(), 'todos os atalhos aparecem em Todos os atalhos');
both('help.hk.rewardsScan', 'nome do atalho no aviso de tecla trocada');
ok(/name="rewardsScan"/.test(fs.readFileSync(path.join(root, 'renderer/src/web/rewards-scan/rewards-scan-settings.component.html'), 'utf8')), 'a tecla do F9 se escolhe em Configurações');
ok(new Set(listed).size === listed.length, 'atalho repetido em Todos os atalhos');
for (const id of listed) both('help.hk.' + id, 'nome do atalho');
for (const id of TOP_HOTKEYS) both('help.top.' + id, 'frase do cartão');
ok(TOP_HOTKEYS.includes('priceLocked') && !TOP_HOTKEYS.includes('priceCheck'), 'o preço que fica aberto é o dos mais usados');
for (const g of groups) {
  both('help.mo.' + g.id, 'grupo de atalhos');
  for (const row of g.rows) {
    both(row.label, 'linha de atalho');
    ok(row.keys.length === 1 || row.keys.length === 2, `${row.label}: uma ou duas teclas`);
    // Keys read inside an overlay swap only among themselves (hotkey-swap groups).
    for (const id of row.keys) ok((swap.hotkeyGroup(id) !== 'global') === !!g.single, `${id}: grupo de tecla única diferente do da troca`);
  }
}
ok(!LISTED_HOTKEYS.includes('rewardsScan') && !GAME_HOTKEYS.includes('rewardsScan'), 'a leitura do F9 não aparece na Ajuda nem na pesquisa');
ok(!GAME_HOTKEYS.some((id) => swap.hotkeyGroup(id) !== 'global'), '"Qual atalho?" não lista tecla de painel aberto');
ok(hasConflict('ctrl+f8', ['Ctrl+F8']), 'conflito sem diferença de maiúsculas');
ok(!hasConflict('', ['']), 'tecla vazia nunca é conflito');
same(refusedKey({ rewardsScan: 'F9', priceCheck: 'Ctrl+D' }, ['F9']), { route: SETTINGS_KEY_ROUTE }, 'tecla recusada que só existe em Configurações leva para lá');
same(refusedKey({ rewardsScan: 'F9', priceCheck: 'Ctrl+D' }, ['F9', 'Ctrl+D']), { id: 'priceCheck' }, 'a recusada que está na Ajuda vem primeiro');
same(refusedKey({ rewardsScan: '', priceCheck: 'Ctrl+D' }, []), {}, 'nada recusado');

// "Not working": every node is reachable, every text exists in both languages.
const reach = new Set();
const walk = (id) => {
  if (reach.has(id)) return;
  reach.add(id);
  const n = FIX_NODES[id];
  ok(!!n, `pergunta ${id} não existe`);
  if (!n) return;
  ok(!!(n.q || n.a), `${id}: sem pergunta nem resposta`);
  for (const k of [n.q, n.a, n.go?.label, ...(n.opts ?? []).map((o) => o.label)].filter(Boolean)) both(k, id);
  if (n.go?.route) ok(routes.has(n.go.route.slice(1).split('?')[0]), `${id}: rota ${n.go.route}`);
  if (n.go?.flow) ok(FIX_FLOWS.some((f) => f.id === n.go.flow), `${id}: fluxo ${n.go.flow}`);
  for (const o of n.opts ?? []) walk(o.next);
};
for (const f of FIX_FLOWS) {
  both(f.title, 'título do problema');
  ok(icons.includes(`${f.icon}:`), `ícone ${f.icon}`);
  walk(f.start);
}
for (const f of FIX_FLOWS) ok(flowTextKeys(f).every((k) => pt.has(k)) && flowTextKeys(f).length > 1, `${f.id}: textos da pesquisa`);
same([...reach].sort(), Object.keys(FIX_NODES).sort(), 'toda pergunta é alcançável');
for (const k of ['help.fix.keyOff', 'help.fix.keyUnset', 'help.fix.keyRefused', 'help.fix.keyOk', 'help.fix.goChange', 'help.fix.goContact']) both(k, 'resposta do atalho');
for (const s of [...HELP_PT, ...HELP_EN]) ok(!!s.short, `${s.id}: sem frase curta`);

// Links into the page: other screens open it by address.
const { helpTarget, listOf, GAME_TOPICS } = await import(web + 'help/help-topics.ts');
const target = (q) => helpTarget((k) => new URLSearchParams(q).get(k));
same(target(''), { view: 'home' }, 'sem nada abre o começo');
same(target('tab=inicio'), { view: 'home' }, 'endereço antigo abre o começo');
same(target('v=keys'), { view: 'keys' }, 'todos os atalhos');
same(target('v=app'), { view: 'app' }, 'porta do aplicativo');
same(target('v=game'), { view: 'game' }, 'porta do jogo');
same([listOf('currency'), listOf(HELP_PT[0].id)], ['game', 'app'], 'voltar para a porta certa');
for (const k of ['app', 'app.d', 'keys', 'keys.d', 'game', 'game.d', 'fix', 'fix.d']) both('help.' + k, 'texto da porta');
same(target('v=fix&p=price'), { view: 'fix', flow: 'price' }, 'problema aberto');
same(target('v=fix'), { view: 'fix', flow: '' }, 'lista de problemas');
same(target('s=currency'), { view: 'topic', id: 'currency' }, 'assunto do jogo');
same(target('s=' + HELP_PT[0].id), { view: 'topic', id: HELP_PT[0].id }, 'assunto do aplicativo');
same(target('s=nada'), { view: 'home' }, 'assunto que não existe abre o começo');
ok(!HELP_PT.some((s) => GAME_TOPICS.some((g) => g.id === s.id)), 'assunto do jogo e do aplicativo com o mesmo nome');
for (const g of GAME_TOPICS) {
  both('start2.topic.' + g.id, 'assunto do jogo');
  both('help.game.' + g.id, 'frase do assunto');
  ok(fs.existsSync(path.join(root, 'renderer/public', g.img)), `${g.id}: imagem ${g.img}`);
}

// Search.
const { searchHelp } = await import(web + 'help/help-search.ts');
const { PT_BR } = await import(web + 'i18n/pt-BR.ts');
const search = (q) => searchHelp(q, { t: (k) => PT_BR[k] ?? k, hotkeys: { priceLocked: 'Ctrl+Alt+D', whiteboard: '' }, keyText: (id) => id, sections: HELP_PT });
same(search('a'), [], 'uma letra não pesquisa');
same(search('xyzxyz'), [], 'nada encontrado');
ok(search('fica aberto').some((h) => h.key === 'priceLocked' && h.snippet === 'Ctrl+Alt+D'), 'acha atalho pelo nome');
ok(search('ctrl+alt+d')[0]?.key === 'priceLocked', 'acha atalho pela tecla');
ok(search('divine').some((h) => h.topic === 'currency'), 'acha moeda');
ok(search('ascendencia').some((h) => h.topic === 'classes'), 'acha sem acento');
ok(search('client.txt').some((h) => h.flow === 'campaign'), 'acha a resposta de um problema');
ok(search('aceleracao').some((h) => h.flow === 'freeze'), 'acha o problema de travamento');
// Regression (24/12 tests): words players type that found nothing.
const { EN } = await import(web + 'i18n/en.ts');
const searchEn = (q) => searchHelp(q, { t: (k) => EN[k] ?? k, hotkeys: {}, keyText: (id) => id, sections: HELP_EN });
for (const [q, want] of [
  ['serviços', '/servicos?tab=services'],
  ['stash', '/patrimonio'],
  ['stash tracker', '/patrimonio'],
  ['profit', '/patrimonio'],
  ['flip', '/economia'],
  ['gamble', '/economia'],
  ['ritual', '/economia'],
  ['comparador', '/upgrader'],
  ['emoção', '/ferramentas?tab=anoints'],
  ['whiteboard', 'whiteboard'],
  ['lousa', 'whiteboard'],
  ['debug.log', '/ajuda?v=fix'],
  ['travou', 'freeze'],
  ['smartscreen', 'windows'],
]) {
  for (const [lang, run] of [['pt', search], ['en', searchEn]]) {
    const hits = run(q);
    ok(hits.some((h) => [h.route, h.key, h.flow, h.topic].includes(want)), `${lang}: "${q}" acha ${want} (${hits.map((h) => h.title).join(', ')})`);
    ok(hits.every((h) => h.title && h.snippet), `${lang}: "${q}" com título e frase`);
  }
}
for (const list of [HELP_PT, HELP_EN]) {
  const text = (id) => JSON.stringify(list.find((s) => s.id === id));
  ok(!/colar o Regex|pasting the Regex/.test(text('regex')), 'Regex: a dica cita só opções que existem');
  ok(!/Relíquias/.test(text('regex')), 'Regex: Relics com o mesmo nome no texto todo');
  for (const tab of list === HELP_PT ? ['Cotações', 'Começo de liga', 'Flip', 'Pelo nome', 'Gamble'] : ['Rates', 'League start', 'Flip', 'By name', 'Gamble']) ok(text('economia').includes(`**${tab}**`), `Economia: falta ${tab}`);
}

// Screen fixes from the 21/12 tests.
const articleHtml = fs.readFileSync(path.join(root, 'renderer/src/web/help/help-article.component.html'), 'utf8');
ok(!/\{\{ (section\(\)|s)\.intro \}\}/.test(articleHtml), 'introdução das telas mostra **negrito** como texto');
for (const s of [...HELP_PT, ...HELP_EN].filter((x) => x.id === 'castelos')) ok(!/Configurações|Settings/.test(s.intro), 'Castelos: botão não fica mais ao lado das Configurações');
// Accessibility fixes from the 24/12 tests.
const src = (f) => fs.readFileSync(path.join(root, 'renderer/src', f), 'utf8');
const appearance = src('web/settings/settings-appearance.component.html');
ok(/type="range"[^>]*\[attr\.aria-label\]="'set\.appScale' \| t"/.test(appearance), 'Escala da interface: controle com nome');
ok(/icon-btn"[^>]*\[attr\.aria-label\]="'set\.reset' \| t"/.test(appearance), 'Escala da interface: botão com nome');
ok(/type="number"[^>]*aria-label/.test(src('web/economy/economy-converter.component.html')), 'Conversor: campo com nome');
ok(/input\[type='range'\]:focus-visible \{\s*outline: 2px/.test(src('assets/styles.scss')), 'controle deslizante mostra o foco');
ok(/<button type="button" class="go"/.test(src('web/leveling/campaign-perf.component.html')), 'Desempenho: ato abre pelo teclado');
const { isMacroCommand } = await import(web + 'macros/macro-icons.ts');
same(['/', '/ ', 'exit', '/exit', ' /dnd '].map(isMacroCommand), [false, false, false, true, true], 'comando de macro precisa de algo depois da barra');
const sideNav = fs.readFileSync(path.join(root, 'renderer/src/web/ui/side-nav.component.ts'), 'utf8');
ok(sideNav.includes("'[attr.title]': 'null'"), 'menu lateral não deixa a chave crua virar balão do navegador');
const rawDict = (f) => Object.fromEntries([...fs.readFileSync(path.join(root, 'renderer/src/web/i18n', f), 'utf8').matchAll(/^\s*'([^']+)': '((?:[^'\\]|\\.)*)'/gm)].map((m) => [m[1], m[2]]));
for (const [lang, d] of [['pt', rawDict('pt-BR.ts')], ['en', rawDict('en.ts')]]) {
  for (const k of ['craft.actions']) ok(!/\(s\)/.test(d[k] ?? ''), `${lang}: ${k} com (s)`);
  for (const k of ['craft.action', 'help.hk.movedTo', 'help.hk.movedNone', 'tools.removeSure', 'help.st.log', 'help.st.logWait', 'help.st.noLog', 'log.error']) ok(!!d[k], `${lang}: falta ${k}`);
  ok(/Upgrader/.test(d['pob.up.fromItem.noBuild'] ?? ''), `${lang}: item sem personagem aponta para o Upgrader`);
  ok(/Comece aqui|Start here/.test(d['wb.set.noKey'] ?? ''), `${lang}: Lousa aponta para Comece aqui`);
}

// Regression: with the game closed the Start here badge said "not found" and the footer said "following the game".
const { shownLogStatus } = await import(web + 'background/log-status.ts');
same([['ok', false], ['ok', true], ['ok', undefined], ['not-found', true], ['error', true], ['waiting', true]].map(([s, gone]) => shownLogStatus(s, gone)), ['ok', 'waiting', 'ok', 'not-found', 'error', 'waiting'], 'rodapé com o jogo fechado');

console.log(errors ? `${errors} erro(s) em ${checked} verificações` : `Ajuda OK (${checked} verificações)`);
process.exit(errors ? 1 : 0);
