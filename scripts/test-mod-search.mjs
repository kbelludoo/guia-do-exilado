// Usage: npm run test:mod-search
// One saved search (Tablets/Relics/Bases) → stash regex: avoided mods, "at least N", cut order past 250 characters,
// saved searches from before avoid/needN, removing picks that no longer fit the chosen types, import checks.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { buildModSearch, modTokens, statLines } = await import('../renderer/src/web/stash-search/mod-regex.ts');
const { selectionSearch, possibleLines } = await import('../renderer/src/web/stash-search/mod-search.ts');
const { emptySelection, pruneSelection, selectionFromSaved } = await import('../renderer/src/web/stash-search/mod-selection.ts');
const { cleanSel } = await import('../renderer/src/web/stash-search/saved-sel.ts');
const { SEARCH_LIMIT } = await import('../renderer/src/web/stash-search/regex.ts');

const root = path.resolve(import.meta.dirname, '..');
const load = (id) => JSON.parse(fs.readFileSync(path.join(root, 'renderer', 'public', 'data', 'regex', `${id}.json`), 'utf8'));
const tablet = load('tablet');
const lines = statLines(tablet);
let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').slice(0, 12).join('\n  ')}`);
  }
};

// Game search: quoted terms joined by AND; "!" negates the whole term.
const stashMatches = (search, item) =>
  [...search.matchAll(/"([^"]*)"/g)].every(([, t]) => (t.startsWith('!') ? !new RegExp(t.slice(1), 'im').test(item) : new RegExp(t, 'im').test(item)));
const terms = (text) => [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
const sel = (p) => ({ ...emptySelection('rings'), ...p });
const search = (s, lang = 'en', data = tablet) => selectionSearch({ kind: 'tablet', sel: s, data, tokens: modTokens(data, lang), lang });
const keyOfPt = (pt) => {
  const l = lines.find((x) => x.pt === pt);
  assert.ok(l, `sem a linha "${pt}" no tablet.json`);
  return l.key;
};
const XP = keyOfPt('Ganho de experiência no mapa aumentado em #%');
const EFF = keyOfPt('Monstros têm a efetividade aumentada em #%');
const STONES = keyOfPt('Quantidade de Pedras-guia encontradas no mapa aumentada em #%');
const BOXES = keyOfPt('Mapa tem uma chance de conter caixas-forte aumentada em #%');

test('seleção nova começa em "todos", sem indesejados e com 2 para "pelo menos"', () => {
  const s = emptySelection();
  assert.equal(s.mode, 'all');
  assert.deepEqual(s.avoid, []);
  assert.equal(s.needN, 2);
});

test('cada mod indesejado vira um termo "!" próprio', () => {
  const tokens = modTokens(tablet, 'en');
  const r = buildModSearch({ required: [], picked: [{ key: XP, gen: 1, min: 0 }], mode: 'all', avoid: [EFF, STONES] }, tokens);
  const t = terms(r.text);
  assert.equal(t.length, 3, r.text);
  assert.equal(t[1], '!' + tokens.term(EFF));
  assert.equal(t[2], '!' + tokens.term(STONES));
  assert.deepEqual(r.cut, []);
});

test('"pelo menos N" faz o mesmo regex que "qualquer um"', () => {
  const tokens = modTokens(tablet, 'en');
  const picked = [XP, EFF, STONES].map((key) => ({ key, gen: 1, min: 0 }));
  const any = buildModSearch({ required: ['x'], picked, mode: 'any' }, tokens);
  const atleast = buildModSearch({ required: ['x'], picked, mode: 'atleast' }, tokens);
  assert.equal(atleast.text, any.text);
  assert.equal(terms(any.text).length, 2);
});

test('passou de 250: obrigatórios ficam, depois os desejados na ordem, depois os indesejados; cut lista o que saiu', () => {
  const tokens = modTokens(tablet, 'en');
  const all = lines.filter((l) => tokens.term(l.key));
  const picked = all.slice(0, 40).map((l) => ({ key: l.key, gen: l.gen, min: 0 }));
  const avoid = all.slice(40, 60).map((l) => l.key);
  const r = buildModSearch({ required: ['abc'], picked, mode: 'all', avoid }, tokens);
  assert.ok(r.text.length <= SEARCH_LIMIT, String(r.text.length));
  assert.equal(r.over, false);
  assert.equal(terms(r.text)[0], 'abc');
  // Every avoided mod is cut once the wanted ones fill the search.
  for (const k of avoid) assert.ok(r.cut.includes(k), k);
  // The first wanted mod always stays.
  assert.ok(!r.cut.includes(picked[0].key));
  const keptWanted = picked.filter((p) => !r.cut.includes(p.key)).map((p) => tokens.term(p.key));
  assert.deepEqual(terms(r.text).slice(1), keptWanted);
  // With room for some: wanted first, then avoided.
  const few = buildModSearch({ required: [], picked: picked.slice(0, 3), mode: 'all', avoid }, tokens);
  assert.ok(few.text.includes('"!'), few.text);
  assert.ok(few.cut.every((k) => avoid.includes(k)), few.cut.join(', '));
});

test('over só quando nem os obrigatórios cabem', () => {
  const tokens = modTokens(tablet, 'en');
  const r = buildModSearch({ required: ['x'.repeat(SEARCH_LIMIT)], picked: [{ key: XP, gen: 1, min: 0 }], mode: 'all', avoid: [EFF] }, tokens);
  assert.equal(r.over, true);
  assert.deepEqual(r.cut.sort(), [XP, EFF].sort());
});

test('mod sem token vai para cut', () => {
  const r = buildModSearch({ required: [], picked: [{ key: 'nada', gen: 1, min: 0 }], mode: 'all', avoid: ['outra'] }, modTokens(tablet, 'en'));
  assert.equal(r.text, '');
  assert.deepEqual(r.cut, ['nada', 'outra']);
});

test('busca salva antiga (sem avoid/needN) abre com os padrões e mantém o modo dela', () => {
  const old = { cls: 'rings', bases: [], attr: '', rarity: ['rare'], mods: { [XP]: 10 }, mode: 'any', minUses: 0, minItemLevel: 0 };
  const s = selectionFromSaved(old);
  assert.equal(s.mode, 'any');
  assert.deepEqual(s.avoid, []);
  assert.equal(s.needN, 2);
  assert.equal(s.allMods, false);
  assert.ok(search(s).text);
  const cleaned = cleanSel(old, 'tablet');
  assert.deepEqual(cleaned.avoid, []);
  assert.equal(cleaned.needN, 2);
  assert.equal(cleaned.mode, 'any');
});

test('importação: avoid, needN e modo conferidos', () => {
  const c = cleanSel({ cls: 'tablet', mods: { [XP]: 5 }, mode: 'atleast', needN: 3.7, avoid: [EFF, EFF, XP, 7, 'constructor'] }, 'tablet');
  assert.equal(c.mode, 'atleast');
  assert.equal(c.needN, 3);
  assert.deepEqual(c.avoid, [EFF, 'constructor']);
  assert.equal(cleanSel({ mode: 'hack', needN: -2 }, 'tablet').mode, 'any');
  assert.equal(cleanSel({ needN: -2 }, 'tablet').needN, 2);
  assert.equal(cleanSel({ needN: 999 }, 'tablet').needN, 20);
  assert.deepEqual(cleanSel({ avoid: 'x' }, 'tablet').avoid, []);
});

test('ao trocar o tipo, escolhas que não rolam nele são removidas (desejadas e indesejadas)', () => {
  const abyssOnly = lines.find((l) => l.subs.length === 1 && l.subs[0] === 'abyss');
  const s = sel({ bases: ['Breach Tablet'], mods: { [XP]: 0, [abyssOnly.key]: 3 }, avoid: [abyssOnly.key + 'x', EFF] });
  const keys = possibleLines(tablet, s).map((l) => l.key);
  const p = pruneSelection(s, keys);
  assert.deepEqual(Object.keys(p.mods), [XP]);
  assert.deepEqual(p.avoid, [EFF]);
  assert.equal(pruneSelection(p, keys), p, 'sem mudança devolve o mesmo objeto');
});

test('altares e caixas-forte adicionais: mínimo 2 só vale no Supervisor', () => {
  for (const key of ['Map contains # additional Shrines', 'Map contains # additional Strongboxes', 'Map contains # additional Essences']) {
    const max = (bases) => possibleLines(tablet, sel({ bases })).find((l) => l.key === key).max;
    assert.deepEqual([max([]), max(['Overseer Tablet']), max(['Ritual Tablet']), max(['Ritual Tablet', 'Overseer Tablet'])], [2, 2, 1, 2], key);
    const text = (bases, min) => search(sel({ bases, mods: { [key]: min } })).text;
    assert.equal(text(['Ritual Tablet'], 2), text(['Ritual Tablet'], 0));
    assert.notEqual(text(['Overseer Tablet'], 2), text(['Overseer Tablet'], 0));
  }
});

// Real items copied from the game (debug-itens.log), as the stash search sees them.
const ABYSS_1_USE = 'Item Class: Tablet\nRarity: Unique\nUnforeseen Consequences\nAbyss Tablet\nItem Level: 80\nAdds Abysses to a Map\n1 use remaining\nMap contains 15 additional Abysses\nMap is overrun by the Abyssal';
const RITUAL_10_USES = 'Item Class: Tablet\nRarity: Rare\nCelestial Challenge\nRitual Tablet\nItem Level: 81\nAdds Ritual Altars to a Map\n10 uses remaining\n5% increased Pack Size in Map\nMonsters have 10% increased Effectiveness\nRerolling Favours at Ritual Altars in Map costs 25% reduced Tribute\nDeferring Favours at Ritual Altars in Map costs 21% reduced Tribute';
const WAYSTONE = 'Item Class: Waystones\nRarity: Rare\nStained Charge\nWaystone (Tier 15)\nMonster Level: 79\nRevives Available: 2 (augmented)\nItem Rarity: +16% (augmented)\nPack Size: +8% (augmented)\nMonster Rarity: +19% (augmented)\nMonster Effectiveness: +13% (augmented)\nWaystone Drop Chance: +60% (augmented)\nItem Level: 81\nMonster Damage Penetrates 14% Elemental Resistances\nMonsters Break Armour equal to 26% of Physical Damage dealt\nMonsters have 18% chance to inflict Bleeding on Hit\nPlayers are periodically Cursed with Temporal Chains\nCan be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.';
const PT_1_USE = 'Classe do Item: Tábua\nRaridade: Único\nTábua do Abismo\nAdiciona Abismos a um mapa\nResta 1 utilização';
const PT_8_USES = 'Classe do Item: Tábua\nRaridade: Raro\nTábua Irradiada\nAdiciona Irradiação a um mapa\nRestam 8 utilizações';

test('usos: mínimo 1 não corta a tábua de 1 uso (singular no jogo); mínimo 2 corta, nos dois idiomas', () => {
  assert.ok(stashMatches(search(sel({ minUses: 1 })).text, ABYSS_1_USE), search(sel({ minUses: 1 })).text);
  assert.ok(stashMatches(search(sel({ minUses: 1 }), 'pt').text, PT_1_USE));
  assert.equal(stashMatches(search(sel({ minUses: 2 })).text, ABYSS_1_USE), false);
  assert.ok(stashMatches(search(sel({ minUses: 2 })).text, RITUAL_10_USES));
  assert.equal(stashMatches(search(sel({ minUses: 11 })).text, RITUAL_10_USES), false);
  assert.equal(stashMatches(search(sel({ minUses: 2 }), 'pt').text, PT_1_USE), false);
  assert.ok(stashMatches(search(sel({ minUses: 8 }), 'pt').text, PT_8_USES));
  assert.equal(stashMatches(search(sel({ minUses: 9 }), 'pt').text, PT_8_USES), false);
});

test('sem tipo marcado, a busca só pega tábuas (não a pedra-guia rara com os mesmos dizeres)', () => {
  const tokens = modTokens(tablet, 'en');
  for (const p of [{ rarity: ['rare'] }, { mods: { [EFF]: 0 } }, { mods: { [EFF]: 10 } }, { mods: { [XP]: 0 }, mode: 'any' }, { minUses: 1 }]) {
    const r = search(sel(p));
    assert.equal(stashMatches(r.text, WAYSTONE), false, r.text);
  }
  for (const l of lines.filter((x) => !x.subs.length || x.subs.length > 6)) {
    const r = search(sel({ mods: { [l.key]: 0 } }));
    if (tokens.term(l.key)) assert.equal(stashMatches(r.text, WAYSTONE), false, r.text);
  }
  assert.ok(stashMatches(search(sel({ rarity: ['rare'], mods: { [EFF]: 10 } })).text, RITUAL_10_USES));
  assert.ok(stashMatches(search(sel({ rarity: ['rare'] }), 'pt').text, PT_8_USES));
  assert.equal(stashMatches(search(sel({ rarity: ['rare'] }), 'pt').text, 'Classe do Item: Pedras-guia\nRaridade: Raro'), false);
});

// Real tablet copied from the game (docs/EXEMPLOS_ITENS.md), as the stash search sees it: no headers, no ranges.
// A search saved with a modifier that left the game (or had another text) still opens and keeps its other picks.
const jewels = load('jewels');
const jewelSearch = (s, lang = 'en') => selectionSearch({ kind: 'base', sel: s, data: jewels, tokens: modTokens(jewels, lang), lang });
test('modificador que saiu do jogo: fora da lista, mas a busca salva com ele continua igual', () => {
  const gone = statLines(jewels).filter((l) => l.old);
  assert.equal(gone.length, 20);
  const old = '#% chance to Poison on Hit';
  assert.ok(gone.some((l) => l.key === old));
  assert.ok(possibleLines(jewels, sel({ cls: 'jewels' })).every((l) => !l.old));
  const saved = selectionFromSaved(cleanSel({ cls: 'jewels', mods: { [old]: 0, '#% increased Damage with Daggers': 9 }, avoid: [gone[0].key] }, 'base'));
  assert.deepEqual(possibleLines(jewels, saved).filter((l) => l.old).map((l) => l.key).sort(), [old, gone[0].key].sort());
  const r = jewelSearch(saved);
  assert.deepEqual([r.over, r.cut], [false, []]);
  assert.ok(stashMatches(r.text, 'Item Class: Jewels\nSapphire\n9% increased Damage with Daggers\n12% chance to Poison on Hit'), r.text);
});
test('tipo de joia: cada uma mostra só os seus, e o Diamante aceita os das três cores', () => {
  const keys = (...bases) => new Set(possibleLines(jewels, sel({ cls: 'jewels', bases })).map((l) => l.key));
  for (const pre of ['', 'Time-Lost ']) {
    const own = ['Ruby', 'Emerald', 'Sapphire'].map((b) => keys(pre + b));
    const all = new Set(own.flatMap((s) => [...s]));
    const diamond = keys(pre + 'Diamond');
    assert.deepEqual([...all].filter((k) => !diamond.has(k)), [], pre + 'Diamond sem mod de alguma cor');
    assert.ok(own.every((s) => s.size > 40 && s.size < diamond.size));
    assert.deepEqual(keys(pre + 'Ruby', pre + 'Emerald'), new Set([...own[0], ...own[1]]));
  }
  assert.equal(keys().size, statLines(jewels).filter((l) => !l.old).length);
  for (const b of jewels.bases) {
    const craft = JSON.parse(fs.readFileSync(new URL(`../renderer/public/data/craft/${b.en.replace(/ /g, '_')}.json`, import.meta.url), 'utf8'));
    const list = keys(b.en);
    assert.ok(list.size >= craft.mods.filter((m) => m.en).length - 1, b.en);
  }
  assert.ok(jewels.mods.every((m) => (m.old ? !m.subs.length : m.subs.length)));
});
test('trocar o tipo de joia tira o mod que ela não aceita; no Diamante ele fica', () => {
  const keysOf = (b) => possibleLines(jewels, sel({ cls: 'jewels', bases: [b] })).map((l) => l.key);
  const ruby = new Set(keysOf('Ruby'));
  const green = keysOf('Emerald').find((k) => !ruby.has(k));
  const s = sel({ cls: 'jewels', bases: ['Emerald'], mods: { [green]: 5 } });
  assert.deepEqual(pruneSelection(s, keysOf('Ruby')).mods, {});
  assert.deepEqual(pruneSelection(s, keysOf('Diamond')).mods, { [green]: 5 });
});
test('"increased Charges" salvo antes abre com o texto do jogo', () => {
  const s = selectionFromSaved(cleanSel({ cls: 'charms', mods: { '#% increased Charges': 28 }, avoid: [] }, 'base'));
  assert.deepEqual(s.mods, { '#% increased maximum Charges': 28 });
  const charms = load('charms');
  const text = selectionSearch({ kind: 'base', sel: s, data: charms, tokens: modTokens(charms, 'pt'), lang: 'pt' }).text;
  assert.ok(stashMatches(text, 'Classe do Item: Patuás\nCargas máximas aumentadas em 28%'), text);
});
test('modificador que só mudou de letra maiúscula não sai da busca salva', () => {
  const s = selectionFromSaved(cleanSel({ cls: 'jewels', mods: { '#% increased Crossbow Reload Speed': 0 }, avoid: [] }, 'base'));
  const list = JSON.parse(fs.readFileSync(new URL('../renderer/public/data/regex/jewels.json', import.meta.url), 'utf8')).mods.flatMap((m) => m.en);
  for (const key of Object.keys(s.mods)) assert.ok(list.includes(key), key);
});
test('modificador de nome longo não é cortado ao salvar', () => {
  const long = statLines(jewels).map((l) => l.key).sort((a, b) => b.length - a.length)[0];
  assert.ok(Object.hasOwn(cleanSel({ cls: 'jewels', mods: { [long]: 0 } }, 'base').mods, long), long);
  assert.deepEqual(cleanSel({ cls: 'jewels', mods: {}, avoid: [long] }, 'base').avoid, [long]);
});

const examples = path.join(root, 'docs', 'EXEMPLOS_ITENS.md');
const block = (heading) => {
  const md = fs.readFileSync(examples, 'utf8').replace(/\r\n/g, '\n');
  const at = md.indexOf(heading);
  if (at < 0) return null;
  const body = md.slice(at).split('```')[1] ?? '';
  return body
    .split('\n')
    .filter((l) => l && !/^-+$/.test(l) && !/^\{.*\}$/.test(l))
    .map((l) => l.replace(/\((\d+(\.\d+)?)-(\d+(\.\d+)?)\)/g, ''))
    .join('\n');
};
if (fs.existsSync(examples)) {
  const irradiated = block('### Tábua Irradiada');
  test('tábua irradiada real: os 4 mods estão no tablet.json e a busca salva acha ela', () => {
    assert.ok(irradiated, 'exemplo não encontrado');
    const other = lines.filter((l) => (!l.subs.length || l.subs.includes('irradiated')) && ![XP, EFF, STONES, BOXES].includes(l.key)).map((l) => l.key);
    const s = sel({ bases: ['Irradiated Tablet'], rarity: ['rare'], mods: { [XP]: 12, [STONES]: 0 }, avoid: [other[0]] });
    const r = search(s, 'pt');
    assert.ok(r.text && !r.over, r.text);
    assert.ok(stashMatches(r.text, irradiated), r.text);
    // Same search with one of its mods avoided, or "at least" with a mod it does not have, hides it.
    assert.equal(stashMatches(search({ ...s, avoid: [EFF] }, 'pt').text, irradiated), false);
    assert.equal(stashMatches(search({ ...s, mods: { [XP]: 16 } }, 'pt').text, irradiated), false);
    assert.ok(stashMatches(search({ ...s, mode: 'atleast', needN: 2, mods: { [XP]: 0, [BOXES]: 0, [other[1]]: 0 } }, 'pt').text, irradiated));
  });
  const delirium = block('### Delirium Tablet');
  test('delirium tablet real (inglês): busca pelo tipo acha ela e não a irradiada', () => {
    assert.ok(delirium, 'exemplo não encontrado');
    const r = search(sel({ bases: ['Delirium Tablet'], rarity: ['normal'] }));
    assert.ok(stashMatches(r.text, delirium), r.text);
    assert.equal(stashMatches(search(sel({ bases: ['Irradiated Tablet'] })).text, delirium), false);
  });
} else {
  console.log('(pulado: docs/EXEMPLOS_ITENS.md não existe nesta pasta)');
}

if (errors) {
  console.log(`\n${errors} de ${checked} testes falharam.`);
  process.exit(1);
}
console.log(`mod search: ${checked} testes OK`);
