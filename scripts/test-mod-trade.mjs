// Usage: npm run test:mod-trade
// Trade search made from a saved Tablets/Relics/Bases search: query shape for every mode, ids per tablet type, and every
// tablet/relic line against the site's stat list (TRADE_STATS_EN or the app's cache; skipped without it).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { TRADE_STAT_GROUP, buildModTradeQuery, buildModTradeUrl, matchModStats, modDefs, modTradeCategory, statsForTypes } = await import(
  '../renderer/src/web/stash-search/mod-trade.ts'
);
const { MOD_TRADE_OVERRIDES, NO_TRADE, TABLET_IMPLICIT, TABLET_USES_STAT, tradeOverrides } = await import('../renderer/src/web/stash-search/mod-trade-overrides.ts');
const { emptySelection } = await import('../renderer/src/web/stash-search/mod-selection.ts');
const { modTokens, statLines } = await import('../renderer/src/web/stash-search/mod-regex.ts');
const { selectionSearch } = await import('../renderer/src/web/stash-search/mod-search.ts');
const { TRADE_SEARCH_BASE, statKey } = await import('../renderer/src/web/map-check/waystone-trade.ts');
const { BASE_CLASS_IDS } = await import('../renderer/src/web/stash-search/base-classes.ts');

const root = path.resolve(import.meta.dirname, '..');
const load = (id) => JSON.parse(fs.readFileSync(path.join(root, 'renderer', 'public', 'data', 'regex', `${id}.json`), 'utf8'));
const tablet = load('tablet');
const relic = load('relic');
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

const A = { id: 'explicit.stat_a', neg: false };
const B = { id: 'explicit.stat_b', neg: false };
const C = { id: 'explicit.stat_c', neg: false };
const N = { id: 'explicit.stat_n', neg: true };
const [k1, k2, k3, k4, k5] = lines.filter((l) => !l.subs.length || l.subs.length > 6).map((l) => l.key);
const stats = new Map([
  [k1, [A]],
  [k2, [N]],
  [k3, [B, C]],
  [k4, [{ id: 'explicit.stat_x', neg: false }]],
]);
const sel = (p) => ({ ...emptySelection('rings'), ...p });
const q = (p, ctx = {}) => buildModTradeQuery('tablet', sel(p), { data: tablet, stats, ...ctx });
const inner = (p, ctx) => q(p, ctx).query.query;

test('altar adicional: mínimo 2 só vai para o site no Supervisor', () => {
  const key = 'Map contains # additional Shrines';
  const min = (base) => {
    const r = buildModTradeQuery('tablet', sel({ bases: [base], mods: { [key]: 2 } }), { data: tablet, stats: new Map([[key, [A]]]) });
    return r.query.query.stats.flatMap((g) => g.filters).find((f) => f.id === A.id).value?.min;
  };
  assert.deepEqual([min('Overseer Tablet'), min('Ritual Tablet')], [2, undefined]);
});

test('mesmo id no quero e no não quero: o não quero sai; "pelo menos" conta ids distintos', () => {
  const shared = new Map([[k1, [A]], [k2, [A]], [k3, [B]]]);
  const r = buildModTradeQuery('tablet', sel({ mods: { [k1]: 0, [k3]: 0 }, avoid: [k2] }), { data: tablet, stats: shared });
  assert.ok(!(r.query.query.stats ?? []).some((g) => g.type === 'not'));
  const n = buildModTradeQuery('tablet', sel({ mods: { [k1]: 0, [k2]: 0 }, mode: 'atleast', needN: 2 }), { data: tablet, stats: shared });
  assert.equal(n.query.query.stats[0].value.min, 1);
});

test('raridade que não vale para relíquia não vai para o trade', () => {
  const r = buildModTradeQuery('relic', sel({ rarity: ['rare'] }), { data: relic, stats: new Map() });
  assert.equal(r.query.query.filters.type_filters.filters.rarity, undefined);
});

test('categorias: tábua, relíquia e base pela classe', () => {
  assert.equal(modTradeCategory('tablet', ''), 'map.tablet');
  assert.equal(modTradeCategory('relic', ''), 'sanctum.relic');
  assert.equal(modTradeCategory('base', 'rings'), 'accessory.ring');
  assert.equal(modTradeCategory('base', 'charms'), 'flask.charm');
  for (const id of BASE_CLASS_IDS) assert.ok(modTradeCategory('base', id), id);
});

test('sem nada: só categoria, status e ordem por preço', () => {
  const r = q({});
  assert.deepEqual(r.query, { query: { status: { option: 'securable' }, filters: { type_filters: { disabled: false, filters: { category: { option: 'map.tablet' } } } } }, sort: { price: 'asc' } });
  assert.deepEqual(r.skipped, []);
});

test('um tipo vai no type (em português no site br); vários tipos, um grupo "um destes" com o implícito de cada tipo', () => {
  assert.equal(inner({ bases: ['Abyss Tablet'] }).type, 'Abyss Tablet');
  assert.equal(inner({ bases: ['Abyss Tablet'] }, { lang: 'pt' }).type, 'Tábua do Abismo');
  assert.equal(inner({ bases: ['Abyss Tablet'] }).stats, undefined);
  const two = inner({ bases: ['Breach Tablet', 'Irradiated Tablet'] });
  assert.equal(two.type, undefined);
  assert.deepEqual(two.stats, [{ type: 'count', value: { min: 1 }, filters: [{ id: 'implicit.stat_2219129443' }, { id: 'implicit.stat_4041853756' }] }]);
  // Wanted mods keep their own groups after the types.
  assert.deepEqual(inner({ bases: ['Breach Tablet', 'Irradiated Tablet'], mods: { [k1]: 0 } }).stats.slice(1), [{ type: 'and', filters: [{ id: A.id }] }]);
});

test('todo tipo de tábua tem o implícito no trade', () => {
  assert.deepEqual(tablet.bases.map((b) => b.en).filter((t) => !TABLET_IMPLICIT[t]), []);
});

test('usos restantes vão para o trade (pseudo do site), com ou sem tipo', () => {
  const uses = { type: 'and', filters: [{ id: TABLET_USES_STAT, value: { min: 10 } }] };
  assert.deepEqual(inner({ minUses: 10 }).stats, [uses]);
  assert.deepEqual(inner({ bases: ['Temple Tablet'], minUses: 10, mods: { [k1]: 5 } }).stats, [uses, { type: 'and', filters: [{ id: A.id, value: { min: 5 } }] }]);
  assert.deepEqual(inner({ bases: ['Abyss Tablet', 'Ritual Tablet'], minUses: 10 }).stats[1], uses);
  assert.equal(buildModTradeQuery('relic', sel({ minUses: 10 }), { data: relic, stats: new Map() }).query.query.stats, undefined);
});

test('raridade: uma vai como está; duas ou três viram "não única"', () => {
  assert.deepEqual(inner({ rarity: ['rare'] }).filters.type_filters.filters.rarity, { option: 'rare' });
  assert.deepEqual(inner({ rarity: ['rare', 'magic'] }).filters.type_filters.filters.rarity, { option: 'nonunique' });
  assert.deepEqual(inner({ rarity: ['rare', 'magic', 'normal'] }).filters.type_filters.filters.rarity, { option: 'nonunique' });
});

test('"todos": grupo and, mod com dois ids em grupo próprio; mínimo e valor negativo', () => {
  assert.deepEqual(inner({ mode: 'all', mods: { [k1]: 10, [k2]: 20, [k3]: 0 } }).stats, [
    { type: 'and', filters: [{ id: A.id, value: { min: 10 } }, { id: N.id, value: { max: -20 } }] },
    { type: 'count', value: { min: 1 }, filters: [{ id: B.id }, { id: C.id }] },
  ]);
});

test('"1 de cada" vira "todos" no trade', () => {
  assert.deepEqual(inner({ mode: 'affix', mods: { [k1]: 0, [k4]: 0 } }).stats, [{ type: 'and', filters: [{ id: A.id }, { id: 'explicit.stat_x' }] }]);
});

test('"qualquer um": um grupo count mínimo 1', () => {
  assert.deepEqual(inner({ mode: 'any', mods: { [k1]: 0, [k3]: 5 } }).stats, [
    { type: 'count', value: { min: 1 }, filters: [{ id: A.id }, { id: B.id, value: { min: 5 } }, { id: C.id, value: { min: 5 } }] },
  ]);
});

test('"pelo menos N": count com N, limitado de 1 ao número de mods', () => {
  const mods = { [k1]: 0, [k3]: 0, [k4]: 0 };
  assert.deepEqual(inner({ mode: 'atleast', needN: 2, mods }).stats[0].value, { min: 2 });
  assert.deepEqual(inner({ mode: 'atleast', needN: 9, mods }).stats[0].value, { min: 3 });
  assert.deepEqual(inner({ mode: 'atleast', needN: 0, mods }).stats[0].value, { min: 1 });
  assert.equal(inner({ mode: 'atleast', needN: 2, mods }).stats[0].filters.length, 4);
});

test('indesejados viram not; sem id vai para skipped (desejado ou indesejado)', () => {
  const r = q({ mods: { [k1]: 0, [k5]: 0 }, avoid: [k2, k3, k5 + '?', k1] });
  assert.deepEqual(r.query.query.stats, [
    { type: 'and', filters: [{ id: A.id }] },
    { type: 'not', filters: [{ id: N.id }, { id: B.id }, { id: C.id }] },
  ]);
  assert.deepEqual(r.skipped, [k5]);
  assert.deepEqual(q({ avoid: [k5] }).skipped, [k5]);
});

test('mod que não rola no tipo escolhido fica fora', () => {
  const abyssOnly = lines.find((l) => l.subs.length === 1 && l.subs[0] === 'abyss').key;
  const m = new Map([[abyssOnly, [A]]]);
  assert.equal(buildModTradeQuery('tablet', sel({ bases: ['Breach Tablet'], mods: { [abyssOnly]: 0 } }), { data: tablet, stats: m }).query.query.stats, undefined);
});

test('base: ilvl mínimo, preço, status e URL', () => {
  const rings = load('rings');
  const r = buildModTradeQuery('base', sel({ cls: 'rings', minItemLevel: 82 }), { data: rings, stats: new Map(), league: 'Rise of the Abyssal', status: 'online', price: { currency: 'divine', min: 1, max: 0 } });
  assert.deepEqual(r.query.query.filters.type_filters.filters, { category: { option: 'accessory.ring' }, ilvl: { min: 82 } });
  assert.deepEqual(r.query.query.filters.trade_filters, { filters: { price: { option: 'divine', min: 1 } } });
  assert.deepEqual(r.query.query.status, { option: 'online' });
  // The site ignores "?q=" since 18/12/2026: the query goes in the path as base64url gzip.
  assert.ok(r.url.startsWith(TRADE_SEARCH_BASE + 'Rise%20of%20the%20Abyssal/H4sI'));
  assert.doesNotMatch(r.url, /[\s{}"?=+]/);
  const code = buildModTradeUrl('', r.query).slice((TRADE_SEARCH_BASE + 'Standard/').length);
  assert.deepEqual(JSON.parse(zlib.gunzipSync(Buffer.from(code, 'base64url')).toString('utf8')), r.query.query);
});

test('ids por tipo de tábua: Supervisor tem o seu e também o comum; as outras só o comum; sem tipo os dois', () => {
  const shrines = 'Map contains # additional Shrines';
  const m = matchModStats(modDefs(tablet), [{ id: 'explicit', entries: [] }], MOD_TRADE_OVERRIDES.tablet);
  const all = m.ids.get(shrines);
  assert.deepEqual(statsForTypes(all, ['Overseer Tablet']).map((s) => s.id), ['explicit.stat_3042527515', 'explicit.stat_1468737867']);
  assert.deepEqual(statsForTypes(all, ['Ritual Tablet']).map((s) => s.id), ['explicit.stat_1468737867']);
  assert.equal(statsForTypes(all, []).length, 2);
  assert.equal(statsForTypes(all, ['Overseer Tablet', 'Ritual Tablet']).length, 2);
  const one = buildModTradeQuery('tablet', sel({ bases: ['Overseer Tablet'], mods: { [shrines]: 0 } }), { data: tablet, stats: m.ids });
  assert.deepEqual(one.query.query.stats, [{ type: 'count', value: { min: 1 }, filters: [{ id: 'explicit.stat_3042527515' }, { id: 'explicit.stat_1468737867' }] }]);
  for (const key of ['Map contains # additional Strongboxes', 'Map contains # additional Essences', 'Map contains # additional Azmeri Spirits']) {
    assert.equal(statsForTypes(m.ids.get(key), ['Overseer Tablet']).length, 2, key);
    assert.equal(statsForTypes(m.ids.get(key), ['Expedition Tablet']).length, 1, key);
  }
});

test('casamento: só texto exato ou oposto, nunca a forma solta', () => {
  const groups = [
    {
      id: 'explicit',
      entries: [
        { id: 'explicit.stat_1', text: 'Map contains an additional Rare Chest' },
        { id: 'explicit.stat_2', text: 'Delirium Fog in Map dissipates #% faster' },
        { id: 'explicit.stat_3', text: '#% increased Experience gain in Map' },
      ],
    },
  ];
  const m = matchModStats(modDefs(tablet), groups);
  assert.equal(m.ids.get('Map contains # additional Rare Chests'), undefined);
  assert.deepEqual(m.ids.get('Delirium Fog in Map dissipates #% slower'), [{ id: 'explicit.stat_2', neg: true }]);
  assert.deepEqual(m.ids.get('#% increased Experience gain in Map'), [{ id: 'explicit.stat_3', neg: false }]);
  assert.ok(m.missing.some((x) => x.id === 'Map contains # additional Rare Chests'));
});

// The 12 tablets copied from the game by the author (debug-itens.log, English client, Ctrl+Alt+C).
const REAL_TABLETS = [
  `Item Class: Tablet
Rarity: Unique
Unforeseen Consequences
Abyss Tablet
--------
Item Level: 80
--------
{ Implicit Modifier }
Adds Abysses to a Map
1 use remaining
--------
{ Unique Modifier }
Map contains 15(14-18) additional Abysses
Map is overrun by the Abyssal — Unscalable Value
--------
The Well was naught.
The Precursors dug too deep.
The Well always had been.
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Unique
Freedom of Faith
Ritual Tablet
--------
Item Level: 81
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
5 uses remaining
--------
{ Unique Modifier }
Favours at Ritual Altars in Area costs 13(10-15)% increased Tribute
{ Unique Modifier }
Can Reroll Favours at Ritual Altars in your Maps twice as many times — Unscalable Value
--------
When darkness comes, we pray for light.
When darkness is all that there is,
we pray for death.
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Interdimensional Provocation
Abyss Tablet
--------
Item Level: 79
--------
{ Implicit Modifier }
Adds Abysses to a Map
10 uses remaining
--------
{ Prefix Modifier "Abounding" (Tier: 1) }
Map has 16(15-20)% increased Monster Rarity
{ Prefix Modifier "Summoner's" (Tier: 1) }
Map contains an additional Summoning Circle
{ Suffix Modifier "of Shrines" (Tier: 1) }
Map has 88(70-100)% increased chance to contain Shrines
{ Suffix Modifier "of Champions" (Tier: 1) }
3(2-3) additional Rare Monsters are spawned from Abysses in Map
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Godless Commandment
Ritual Tablet
--------
Item Level: 80
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Teeming" (Tier: 1) }
Map has 39(30-40)% increased Magic Monsters
{ Prefix Modifier "Challenger's" (Tier: 1) }
Monsters have 12(10-15)% increased Effectiveness
{ Suffix Modifier "of the Cult" (Tier: 1) }
Revived Monsters from Ritual Altars in Map have 34(25-40)% increased chance to be Rare
{ Suffix Modifier "of Prayers" (Tier: 1) }
Ritual Altars in Map allow rerolling Favours 3(1-3) additional times
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Celestial Judgment
Ritual Tablet
--------
Item Level: 80
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Crystallised" (Tier: 1) }
Map contains an additional Essence — Unscalable Value
{ Prefix Modifier "Collector's" (Tier: 1) }
8(8-12)% increased Rarity of Items found in Map
{ Suffix Modifier "of Devotion" (Tier: 1) }
Deferring Favours at Ritual Altars in Map costs 30(30-20)% reduced Tribute
{ Suffix Modifier "of the Dogma" (Tier: 1) }
Rerolling Favours at Ritual Altars in Map costs 27(30-20)% reduced Tribute
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Eerie Terraform
Ritual Tablet
--------
Item Level: 81
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Abounding" (Tier: 1) }
Map has 20(15-20)% increased Monster Rarity
{ Prefix Modifier "Bountiful" (Tier: 1) }
30(25-35)% increased Gold found in Map
{ Suffix Modifier "of the Dogma" (Tier: 1) }
Rerolling Favours at Ritual Altars in Map costs 24(30-20)% reduced Tribute
{ Suffix Modifier "of Devotion" (Tier: 1) }
Deferring Favours at Ritual Altars in Map costs 21(30-20)% reduced Tribute
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Otherworldly Injunction
Ritual Tablet
--------
Item Level: 80
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Elevated" (Tier: 1) }
16(12-18)% increased Experience gain in Map
{ Prefix Modifier "Challenger's" (Tier: 1) }
Monsters have 13(10-15)% increased Effectiveness
{ Suffix Modifier "of the Cult" (Tier: 1) }
Revived Monsters from Ritual Altars in Map have 25(25-40)% increased chance to be Rare
{ Suffix Modifier "of Prayers" (Tier: 1) }
Ritual Altars in Map allow rerolling Favours 2(1-3) additional times
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Otherworldly Instigation
Ritual Tablet
--------
Item Level: 79
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Bountiful" (Tier: 1) }
29(25-35)% increased Gold found in Map
{ Prefix Modifier "Crystallised" (Tier: 1) }
Map contains an additional Essence — Unscalable Value
{ Suffix Modifier "of Prayers" (Tier: 1) }
Ritual Altars in Map allow rerolling Favours an additional time
{ Suffix Modifier "of Devotion" (Tier: 1) }
Deferring Favours at Ritual Altars in Map costs 24(30-20)% reduced Tribute
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Unique
Freedom of Faith
Ritual Tablet
--------
Item Level: 80
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
5 uses remaining
--------
{ Unique Modifier }
Favours at Ritual Altars in Area costs 13(10-15)% increased Tribute
{ Unique Modifier }
Can Reroll Favours at Ritual Altars in your Maps twice as many times — Unscalable Value
--------
When darkness comes, we pray for light.
When darkness is all that there is,
we pray for death.
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Otherworldly Injunction
Ritual Tablet
--------
Item Level: 80
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Elevated" (Tier: 1) }
16(12-18)% increased Experience gain in Map
{ Prefix Modifier "Challenger's" (Tier: 1) }
Monsters have 13(10-15)% increased Effectiveness
{ Suffix Modifier "of the Cult" (Tier: 1) }
Revived Monsters from Ritual Altars in Map have 25(25-40)% increased chance to be Rare
{ Suffix Modifier "of Prayers" (Tier: 1) }
Ritual Altars in Map allow rerolling Favours 2(1-3) additional times
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Rare
Celestial Challenge
Ritual Tablet
--------
Item Level: 81
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
10 uses remaining
--------
{ Prefix Modifier "Breeding" (Tier: 1) }
5(5-7)% increased Pack Size in Map
{ Prefix Modifier "Challenger's" (Tier: 1) }
Monsters have 10(10-15)% increased Effectiveness
{ Suffix Modifier "of the Dogma" (Tier: 1) }
Rerolling Favours at Ritual Altars in Map costs 25(30-20)% reduced Tribute
{ Suffix Modifier "of Devotion" (Tier: 1) }
Deferring Favours at Ritual Altars in Map costs 21(30-20)% reduced Tribute
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
  `Item Class: Tablet
Rarity: Unique
Freedom of Faith
Ritual Tablet
--------
Item Level: 79
--------
{ Implicit Modifier }
Adds Ritual Altars to a Map
5 uses remaining
--------
{ Unique Modifier }
Favours at Ritual Altars in Area costs 10(10-15)% increased Tribute
{ Unique Modifier }
Can Reroll Favours at Ritual Altars in your Maps twice as many times — Unscalable Value
--------
When darkness comes, we pray for light.
When darkness is all that there is,
we pray for death.
--------
Can be used in a personal Map Device to add modifiers to a Map.`,
];

// What the trade site does with a query, on a parsed item: type, rarity, stat groups (and / count / not, min and max).
const SINGULAR_ALIASES = {
  // The site keeps the singular under the plural's id; tablet.json has no such wording for this line.
  'ritual altars in map allow rerolling favours an additional time': ['Ritual Altars in Map allow rerolling Favours # additional times', 1],
};
const parseTablet = (text, ids) => {
  const lines = text.split('\n');
  const type = tablet.bases.find((b) => lines.includes(b.en)).en;
  const uses = Number(/(\d+) uses? remaining/.exec(text)[1]);
  const values = new Map([[TABLET_IMPLICIT[type], uses], [TABLET_USES_STAT, uses]]);
  let header = '';
  for (const l of lines) {
    if (l.startsWith('{')) {
      header = l;
      continue;
    }
    if (l.startsWith('--')) header = '';
    if (!/Prefix|Suffix/.test(header)) continue;
    const plain = l.replace(/\((\d+(\.\d+)?)-(\d+(\.\d+)?)\)/g, '').replace(/ — .*$/, '');
    const value = Number(/\d+(\.\d+)?/.exec(plain)?.[0] ?? 1);
    const alias = SINGULAR_ALIASES[plain.toLowerCase()];
    const line = alias ? lines_.find((x) => x.key === alias[0]) : lines_.find((x) => [x.en, ...x.alt.map((a) => a.en)].some((f) => statKey(f) === statKey(plain)));
    assert.ok(line, `linha sem chave no tablet.json: ${plain}`);
    for (const st of statsForTypes(ids.get(line.key) ?? [], [type])) values.set(st.id, st.neg ? -value : value);
  }
  return { type, rarity: /^Rarity: (\w+)/m.exec(text)[1].toLowerCase(), values };
};
const lines_ = lines;
const filterHits = (f, values) => values.has(f.id) && (f.value?.min === undefined || values.get(f.id) >= f.value.min) && (f.value?.max === undefined || values.get(f.id) <= f.value.max);
const tradeMatches = (query, item) => {
  const q = query.query;
  if (q.type && q.type !== item.type) return false;
  const rarity = q.filters.type_filters.filters.rarity?.option;
  if (rarity && (rarity === 'nonunique' ? item.rarity === 'unique' : rarity !== item.rarity)) return false;
  return (q.stats ?? []).every((g) => {
    const hits = g.filters.filter((f) => filterHits(f, item.values)).length;
    if (g.type === 'and') return hits === g.filters.length;
    if (g.type === 'not') return !g.filters.some((f) => item.values.has(f.id));
    return hits >= g.value.min;
  });
};
// What the stash search sees: no headers, no ranges, no advanced notes.
const stashText = (text) =>
  text
    .split('\n')
    .filter((l) => l && !/^-+$/.test(l) && !/^\{.*\}$/.test(l))
    .map((l) => l.replace(/\((\d+(\.\d+)?)-(\d+(\.\d+)?)\)/g, '').replace(/ — .*$/, ''))
    .join('\n');
const stashMatches = (search, item) =>
  [...search.matchAll(/"([^"]*)"/g)].every(([, t]) => (t.startsWith('!') ? !new RegExp(t.slice(1), 'im').test(item) : new RegExp(t, 'im').test(item)));

// Real site data: TRADE_STATS_EN (api/trade2/data/stats JSON) or the app's cache.
const siteStats = (lang) => {
  const env = process.env[`TRADE_STATS_${lang.toUpperCase()}`];
  if (env) return JSON.parse(fs.readFileSync(env, 'utf8')).result;
  const cache = process.env.APPDATA && path.join(process.env.APPDATA, 'guia-do-exilado', 'price-data', `trade-data-${lang}.json`);
  return cache && fs.existsSync(cache) ? JSON.parse(fs.readFileSync(cache, 'utf8')).stats : null;
};
const site = siteStats('en');
if (site) {
  const known = new Set(site.flatMap((g) => g.entries.map((e) => e.id)));
  test('dados do site: implícitos das tábuas e o pseudo de usos existem', () => {
    for (const id of [...Object.values(TABLET_IMPLICIT), TABLET_USES_STAT]) assert.ok(known.has(id), id);
  });
  test('tábuas reais: regex do baú e busca do trade dizem a mesma coisa em cada cenário', () => {
    const ids = matchModStats(modDefs(tablet), site, MOD_TRADE_OVERRIDES.tablet).ids;
    const items = REAL_TABLETS.map((t) => ({ text: stashText(t), item: parseTablet(t, ids) }));
    const tokens = modTokens(tablet, 'en');
    const key = (en) => lines.find((l) => l.en === en).key;
    const EFF = key('Monsters have #% increased Effectiveness');
    const GOLD = key('#% increased Gold found in Map');
    const XP = key('#% increased Experience gain in Map');
    const REROLL = key('Ritual Altars in Map allow rerolling Favours # additional times');
    const DEFER = key('Deferring Favours at Ritual Altars in Map costs #% reduced Tribute');
    const RARITY = key('Map has #% increased Monster Rarity');
    const ESSENCE = key('Map contains # additional Essences');
    const types = [[], ['Ritual Tablet'], ['Abyss Tablet'], ['Abyss Tablet', 'Ritual Tablet'], ['Breach Tablet', 'Irradiated Tablet']];
    const rarities = [[], ['rare'], ['rare', 'magic'], ['rare', 'magic', 'normal']];
    const uses = [0, 1, 5, 6, 10, 11];
    const mods = [
      {},
      { mods: { [EFF]: 12 } },
      { mods: { [GOLD]: 0 } },
      { mods: { [REROLL]: 2 } },
      { mods: { [REROLL]: 0 } },
      { mods: { [ESSENCE]: 0 } },
      { mods: { [DEFER]: 24 } },
      { mods: { [RARITY]: 16 } },
      { mods: { [XP]: 0 }, avoid: [EFF] },
      { mods: { [GOLD]: 0, [XP]: 0 }, mode: 'any' },
      { mods: { [GOLD]: 30, [DEFER]: 0 } },
      { avoid: [GOLD] },
    ];
    const diff = [];
    let compared = 0;
    let found = 0;
    for (const bases of types)
      for (const rarity of rarities)
        for (const minUses of uses)
          for (const m of mods) {
            const s = sel({ bases, rarity, minUses, ...m });
            const regex = selectionSearch({ kind: 'tablet', sel: s, data: tablet, tokens, lang: 'en' });
            if (!regex.text) continue;
            const trade = buildModTradeQuery('tablet', s, { data: tablet, stats: ids }).query;
            for (const { text, item } of items) {
              compared++;
              const a = stashMatches(regex.text, text);
              const b = tradeMatches(trade, item);
              if (a && b) found++;
              if (a !== b) diff.push(`${JSON.stringify({ bases, rarity, minUses, ...m })} → ${text.split('\n')[2]}: regex ${a}, trade ${b} (${regex.text})`);
            }
          }
    assert.deepEqual([...new Set(diff)].slice(0, 12), []);
    // Not a pass by finding nothing: many scenarios do find real tablets.
    assert.ok(compared > 10000 && found > 1000, `${compared} / ${found}`);
  });
  const report = [];
  for (const [kind, data] of [['tablet', tablet], ['relic', relic]]) {
    const m = matchModStats(modDefs(data), site, tradeOverrides(kind), TRADE_STAT_GROUP[kind]);
    test(`dados do site: toda linha de ${kind} acha id ou está em NO_TRADE`, () => {
      assert.deepEqual(m.missing.map((x) => x.id).filter((k) => !NO_TRADE[kind].has(k)), []);
    });
    test(`dados do site: ids da tabela de ${kind} existem no grupo ${TRADE_STAT_GROUP[kind]}`, () => {
      const group = new Set(site.find((g) => g.id === TRADE_STAT_GROUP[kind]).entries.map((e) => e.id));
      for (const list of Object.values(MOD_TRADE_OVERRIDES[kind])) for (const s of list) assert.ok(group.has(s.id), s.id);
    });
    test(`dados do site: NO_TRADE de ${kind} realmente não acha id`, () => {
      for (const k of NO_TRADE[kind]) assert.ok(!m.ids.has(k), k);
    });
    report.push(`${kind}: ${m.ids.size} com id, ${m.missing.length} sem`);
  }
  test('dados do site: bases de todas as classes, ids conhecidos e NO_TRADE certo', () => {
    let found = 0;
    let missing = 0;
    for (const cls of BASE_CLASS_IDS) {
      const m = matchModStats(modDefs(load(cls)), site, tradeOverrides('base', cls), TRADE_STAT_GROUP.base);
      for (const list of m.ids.values()) for (const s of list) assert.ok(known.has(s.id), `${cls}: ${s.id}`);
      const odd = m.missing.map((x) => x.id).filter((k) => !NO_TRADE.base.has(k));
      assert.deepEqual(odd, [], cls);
      found += m.ids.size;
      missing += m.missing.length;
    }
    report.push(`bases: ${found} com id, ${missing} sem`);
  });
  const sitePt = siteStats('pt');
  if (sitePt) {
    test('dados do site em português: os ids das tábuas existem no site br', () => {
      const br = new Set(sitePt.flatMap((g) => g.entries.map((e) => e.id)));
      const m = matchModStats(modDefs(tablet), site, MOD_TRADE_OVERRIDES.tablet);
      const absent = [...m.ids.values()].flat().filter((s) => !br.has(s.id)).map((s) => s.id);
      assert.deepEqual(absent, []);
    });
  }
  console.log('(' + report.join('; ') + ')');
} else {
  console.log('(pulado: sem dados do site em cache, conferência das linhas reais não rodou)');
}

if (errors) {
  console.log(`\n${errors} de ${checked} testes falharam.`);
  process.exit(1);
}
console.log(`mod trade: ${checked} testes OK`);
