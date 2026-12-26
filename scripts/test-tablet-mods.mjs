// Mods that start checked on a rare tablet (price-check/filters/tablet-mods.ts).
// The part with whole items needs the trade lists the app saved; without them it is skipped.
// Usage: node --no-warnings scripts/test-tablet-mods.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadTradeData, makePriceData, root, runner } from './item-fixtures.mjs';

const { TABLET_MODS, MAX_TABLET_MODS, checkTabletMods } = await import('../renderer/src/web/price-check/filters/tablet-mods.ts');
const { parseItem } = await import('../renderer/src/parser/item-parser.ts');
const { buildPlan } = await import('../renderer/src/web/price-check/filters/create-plan.ts');
const { test, note, done } = runner('mods de tablet');

const [OMENS, GOLD, XP, TRIBUTE, REROLLS] = ['4219853180', '1276056105', '57434274', '159726667', '120737942'];
const stat = (id, extra = {}) => ({ key: id, kind: 'stat', tradeId: 'explicit.stat_' + id, tag: 'explicit', text: id, value: 1, enabled: true, min: 1, max: null, ...extra });
const on = (stats, base = 'Ritual Tablet') => checkTabletMods(stats, base).filter((s) => s.enabled).map((s) => s.key);

test('os oito tipos do jogo têm lista, sem mod repetido', () => {
  const bases = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/regex/tablet.json'), 'utf8')).bases.map((b) => b.en);
  assert.deepEqual(Object.keys(TABLET_MODS).sort(), bases.sort());
  for (const [base, { strong, weak }] of Object.entries(TABLET_MODS)) assert.equal(new Set([...strong, ...weak]).size, strong.length + weak.length, base);
});

test('os oito tipos têm imagem no app', () => {
  const pub = path.join(root, 'renderer/public');
  const icons = JSON.parse(fs.readFileSync(path.join(pub, 'data/icons-extra.json'), 'utf8'));
  for (const base of Object.keys(TABLET_MODS)) assert.ok(fs.existsSync(path.join(pub, icons[base.toLowerCase()] ?? 'sem-imagem')), base);
});

test('só os fortes; os fracos entram quando não há forte', () => {
  assert.deepEqual(on([stat(GOLD), stat(XP), stat(OMENS)]), [OMENS]);
  assert.deepEqual(on([stat(GOLD), stat(XP)]), [XP]);
});

test('Temple: experiência e raridades só entram sem nenhum forte', () => {
  const [CRYSTAL, RARITY, MONSTERS] = ['1940774881', '2306002879', '4142653832'];
  assert.deepEqual(on([stat(GOLD), stat(XP), stat(CRYSTAL)], 'Temple Tablet'), [CRYSTAL]);
  assert.deepEqual(on([stat(GOLD), stat(MONSTERS), stat(RARITY), stat(XP)], 'Temple Tablet'), [MONSTERS, RARITY, XP]);
});

test('nenhum mod da lista ou tipo desconhecido: tudo marcado como antes', () => {
  assert.deepEqual(on([stat(GOLD), stat('1')]), [GOLD, '1']);
  assert.deepEqual(on([stat(OMENS), stat(GOLD)], 'New Tablet'), [OMENS, GOLD]);
  assert.deepEqual(on([stat(OMENS), stat(GOLD)], null), [OMENS, GOLD]);
});

test('no máximo 3, os primeiros da lista', () => {
  const out = on([stat('2017682521'), stat(TRIBUTE), stat(REROLLS), stat(OMENS)]);
  assert.equal(out.length, MAX_TABLET_MODS);
  assert.ok(!out.includes('2017682521'));
});

test('usos restantes, implícito e mod corrompido ficam como estavam; outra origem do mod conta', () => {
  const uses = stat('uses', { tag: 'pseudo', tradeId: 'pseudo.pseudo_number_of_uses_remaining' });
  const implicit = stat('imp', { tag: 'implicit', enabled: false });
  const corrupted = stat('c', { tag: 'enchant', origin: 'corrupted' });
  assert.deepEqual(on([uses, implicit, corrupted, stat(OMENS, { tag: 'desecrated', tradeId: 'desecrated.stat_' + OMENS }), stat(GOLD)]), ['uses', 'c', OMENS]);
});

const trade = loadTradeData();
if (!trade) note('listas do trade não salvas neste PC: parte com itens inteiros pulada');
else {
  const data = await makePriceData(trade.en);
  const text = fs.readFileSync(path.join(root, 'scripts/fixtures/items/ritual-tablet-reduced-tribute.txt'), 'utf8');
  const checked = (tiers) => buildPlan(parseItem(text), data, 0, 'pseudo', tiers).stats.filter((s) => s.enabled).map((s) => s.tradeId);
  test('tablet de verdade: opção ligada marca só o forte, desligada marca todos', () => {
    const best = checked(() => null);
    assert.ok(best.includes('explicit.stat_1345835998') && !best.includes('explicit.stat_2282052746'), best.join());
    assert.ok(checked(undefined).length > best.length);
  });
  test('Overseer: a versão do mod dele, e as duas quando o texto é igual', () => {
    const found = (base, line, rarity = 'Rare\nDoom Song') => {
      const plan = buildPlan(parseItem(`Item Class: Tablet\nRarity: ${rarity}\n${base}\n--------\nItem Level: 80\n--------\n{ Suffix Modifier "x" (Tier: 1) }\n${line}\n`), data, 0);
      return plan.stats.filter((s) => s.tag === 'explicit').map((s) => [s.tradeId, s.min, s.twins?.join() ?? '']);
    };
    assert.deepEqual(found('Overseer Tablet', 'Map contains 2 additional Strongboxes'), [['explicit.stat_3040603554', 2, '']]);
    assert.deepEqual(found('Overseer Tablet of Compartments', 'Map contains 2 additional Strongboxes', 'Magic'), [['explicit.stat_3040603554', 2, '']]);
    assert.deepEqual(found('Overseer Tablet', 'Map contains 2 additional Azmeri Spirits'), [['explicit.stat_775597083', 2, '']]);
    assert.deepEqual(found('Overseer Tablet', 'Map contains an additional Strongbox').map(([id, , twins]) => [id, twins]), [['explicit.stat_3040603554', 'explicit.stat_3240183538']]);
    assert.deepEqual(found('Ritual Tablet', 'Map contains an additional Strongbox').map(([id, , twins]) => [id, twins]), [['explicit.stat_3240183538', '']]);
  });
  test('item mágico copiado: a base vai sem o nome do mod', () => {
    const base = (cls, name) => buildPlan(parseItem(`Item Class: ${cls}\nRarity: Magic\n${name}\n--------\nItem Level: 80\n--------\nx\n`), data, 0).baseType;
    assert.equal(base('Tablet', 'Overseer Tablet of Compartments'), 'Overseer Tablet');
    assert.equal(base('Tablet', 'Brimming Ritual Tablet'), 'Ritual Tablet');
    assert.equal(base('Tablet', 'Teeming Breach Tablet of the Essence'), 'Breach Tablet');
    assert.equal(base('Tablet', 'Irradiated Tablet'), 'Irradiated Tablet');
    assert.equal(base('Relics', 'Tense Urn Relic of Life'), 'Urn Relic');
    assert.equal(base('Charms', 'Botanic Golden Charm of the Bottomless'), 'Golden Charm');
    assert.equal(base('Life Flasks', 'Seething Ultimate Life Flask of the Foliage'), 'Ultimate Life Flask');
  });
  test('todo mod da lista existe no site', () => {
    const known = JSON.stringify(trade.en);
    for (const [base, l] of Object.entries(TABLET_MODS)) for (const id of [...l.strong, ...l.weak]) assert.ok(known.includes('stat_' + id), `${base} ${id}`);
  });
}
done();
