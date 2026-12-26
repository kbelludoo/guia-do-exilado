// Usage: npm run test:nav
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NAV_GROUPS, findNav, linkKey, sameScreen } from '../renderer/src/web/shell/nav-groups.ts';

const WEB = path.resolve(import.meta.dirname, '../renderer/src/web');
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
const labels = (id) => NAV_GROUPS.find((g) => g.id === id)?.links.map((l) => l.label);

assert.deepEqual(NAV_GROUPS.map((g) => g.id), ['featured', 'progress', 'items', 'general', 'tools'], 'grupos na ordem combinada');
assert.deepEqual(labels('featured'), ['nav.help', 'nav.castles', 'nav.vaalTemple', 'nav.upgrader', 'nav.group.services', 'nav.economy', 'nav.patrimony'], 'Em destaque');
assert.deepEqual(labels('items'), ['nav.regex', 'nav.lootfilter', 'nav.craft', 'anoints.title'], 'Itens');
assert.deepEqual(labels('general'), ['nav.mapHistory', 'nav.sessions'], 'Geral');
assert.deepEqual(labels('tools'), ['live.title', 'tools.tab.macros', 'tools.tab.alarm', 'tools.tab.notes', 'tools.tab.wheel'], 'Ferramentas');

const links = NAV_GROUPS.flatMap((g) => g.links);
assert.equal(new Set(links.map(linkKey)).size, links.length, 'nenhuma tela repetida');
assert.ok(NAV_GROUPS[0].links.every((l) => l.tone), 'todo destaque tem cor');

assert.equal(findNav('/historico-mapas', null)?.group.id, 'general');
assert.equal(findNav('/sessoes', null)?.link.label, 'nav.sessions');
assert.equal(findNav('/economia', null)?.group.id, 'featured');
assert.equal(findNav('/ferramentas', 'live')?.group.id, 'tools');
assert.equal(findNav('/ferramentas', null)?.link.label, 'tools.tab.macros', 'sem ?tab= abre Macros');
assert.equal(findNav('/configuracoes', null), null);

// The page animation is skipped only for a tab inside the same screen.
const at = (route, path, tab = null) => ({ route, path, tab });
assert.equal(sameScreen(at('s', '/servicos'), at('s', '/servicos', 'mine')), true, 'abas de Serviços');
assert.equal(sameScreen(at('r', '/regex', 'vendor'), at('r', '/regex', 'waystone')), true, 'abas do Regex');
assert.equal(sameScreen(at('t', '/ferramentas', 'alarm'), at('t', '/ferramentas', 'notes')), false, 'telas diferentes do menu na mesma rota');
assert.equal(sameScreen(at('c', '/campanha'), at('f', '/filtro')), false, 'telas diferentes');

const routes = read('app.routes.ts');
const icons = read('ui/icon.component.ts');
const texts = [read('i18n/pt-BR.ts'), read('i18n/en.ts')];
for (const l of links) {
  assert.ok(routes.includes(`path: '${l.path.slice(1)}'`), `rota de ${l.path}`);
  assert.ok(new RegExp(`^\\s+${l.icon}: '`, 'm').test(icons), `ícone ${l.icon}`);
  for (const t of texts) assert.ok(t.includes(`'${l.label}':`), `texto ${l.label} nos dois idiomas`);
}
for (const g of NAV_GROUPS) for (const t of texts) assert.ok(t.includes(`'${g.label}':`), `texto ${g.label} nos dois idiomas`);

assert.ok(read('map-check/session-recap.component.ts').includes("navigateByUrl('/sessoes')"), '"Ver detalhes" abre a tela Sessões');

// Settings links: every section opens, also with Settings already open.
const { SECTIONS, knownSection } = await import('../renderer/src/web/settings/settings-sections.ts');
for (const s of SECTIONS) assert.equal(knownSection(s.id), s.id, s.id);
// Regression: ?s=support was ignored when Settings was already open.
assert.deepEqual(['support', 'community', 'pob', 'overlays', 'nada', '', null].map(knownSection), ['support', 'community', 'game', 'interface', null, null, null], 'endereço das Configurações');

console.log('menu: ok');
