// Loot Filter screen text, groups, earlier-rule notes and custom sounds. Usage: node --no-warnings scripts/test-lootfilter-text.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const text = await import('../renderer/src/web/lootfilter/lootfilter-text.ts');
const names = await import('../renderer/src/web/lootfilter/lootfilter-names.ts');
const { SHAPE_PATHS } = await import('../renderer/src/web/lootfilter/lootfilter-look.ts');
const { buildGroups, groupLabelKey, subLabelKey } = await import('../renderer/src/web/lootfilter/lootfilter-groups.ts');
const items = await import('../renderer/src/web/lootfilter/lootfilter-items.ts');
const { EN } = await import('../renderer/src/web/i18n/en.ts');
const { PT_BR } = await import('../renderer/src/web/i18n/pt-BR.ts');

const require = createRequire(import.meta.url);
const { parseFilter, serializeFilter } = require('../main/src/lootfilter/filter-parser.cjs');
const { applyIntents, validateIntent } = require('../main/src/lootfilter/filter-intents.cjs');
const { buildView } = require('../main/src/lootfilter/filter-view.cjs');
const { overridesFor } = require('../main/src/lootfilter/filter-overrides.cjs');
const sounds = require('../main/src/lootfilter/alert-sounds.cjs');

let errors = 0;
let checked = 0;
const pending = [];
const test = (name, fn) => {
  checked++;
  const fail = (err) => {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err?.message ?? err).split('\n').join('\n  ')}`);
  };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') pending.push(r.catch(fail));
  } catch (err) {
    fail(err);
  }
};

const root = path.resolve(import.meta.dirname, '..');
const SAMPLE = fs.readFileSync(path.join(root, 'scripts/fixtures/lootfilter-sample.filter'), 'utf8');
const CRLF = SAMPLE.replace(/\r?\n/g, '\r\n');
const allTiers = (view) => view.categories.flatMap((c) => c.tiers);
const groupsOf = (filterText) => buildGroups(buildView(parseFilter(filterText)));
const hasKey = (key) => {
  assert.ok(Object.hasOwn(EN, key), `missing in en.ts: ${key}`);
  assert.ok(Object.hasOwn(PT_BR, key), `missing in pt-BR.ts: ${key}`);
};
const intent = (raw) => {
  const v = validateIntent(raw);
  assert.ok(v, `intent rejected: ${JSON.stringify(raw)}`);
  return v;
};
// A tier with only what buildGroups reads.
const fakeTier = (type, tier, order) => ({ type, tier, order, visibility: 'Show', enabled: true, editable: true, bases: [], exactBases: false, classes: [], thresholds: [], style: {}, hasContinue: false });
const viewOf = (tiers) => ({ categories: [{ id: 'x', tiers }], untagged: 0 });

// Every `$type` rule of lootfilter-groups.ts, read from the source so new rules are covered too.
const GROUP_SRC = fs.readFileSync(path.join(root, 'renderer/src/web/lootfilter/lootfilter-groups.ts'), 'utf8');
const RULE_TYPES = [...GROUP_SRC.matchAll(/^\s*\['([^']+)', '(\w+)', '(\w+)'\],$/gm)].map((m) => ({ type: m[1], group: m[2], sub: m[3] }));

// --- lootfilter-text: names and icons ---

test('tier id and tier name', () => {
  assert.equal(text.tierId({ type: 'currency->leveling', tier: 't1' }), 'currency->leveling|t1');
  assert.equal(text.tierName('currency', 't1'), 't1');
  assert.equal(text.tierName('currency->leveling', 't1'), 'leveling › t1');
  assert.equal(text.tierName('a->b->c', 'x'), 'b › c › x');
  assert.equal(text.tierName('', 'x'), 'x');
  assert.equal(text.tierName('moedas->ótimas', 'nível 1'), 'ótimas › nível 1');
});

test('class icons: specific words before general ones', () => {
  const cases = [
    [['Body Armours'], 'armour'],
    [['Helmets'], 'helmet'],
    [['Gloves'], 'glove'],
    [['Boots'], 'boot'],
    [['Bucklers'], 'buckler'],
    [['Shields'], 'buckler'],
    [['Foci'], 'focus'],
    [['Quivers'], 'quiver'],
    [['Crossbows'], 'crossbow'],
    [['Bows'], 'bow'],
    [['Quarterstaves'], 'qstaff'],
    [['Staves'], 'staff'],
    [['Two Hand Maces'], 'mace'],
    [['Spears'], 'spear'],
    [['Wands'], 'wand'],
    [['Sceptres'], 'sceptre'],
    [['Belts'], 'belt'],
    [['Jewels'], 'diamond'],
    [['Rings'], 'gem'],
    [['Amulets'], 'gem'],
    [['Skill Gems'], 'gem'],
    [['Stackable Currency'], 'coins'],
    [['Waystones'], 'map'],
    [['Map Fragments'], 'map'],
    [['Relics'], 'library'],
    [['Socketable'], 'spark'],
    [['Charms'], 'drop'],
    [['Life Flasks'], 'drop'],
  ];
  for (const [classes, icon] of cases) assert.equal(text.classIcon(classes), icon, classes[0]);
});

test('class icons: the first class that has an icon wins; no class or unknown ones give the bag', () => {
  assert.equal(text.classIcon(['Unknown Thing', 'Bows']), 'bow');
  assert.equal(text.classIcon(['Bows', 'Rings']), 'bow');
  assert.equal(text.classIcon([]), 'bag');
  assert.equal(text.classIcon(['Pinnacle Keys', '']), 'bag');
});

test('look: colors become rgba with the alpha out of 255, missing colors use the fallback', () => {
  assert.deepEqual(text.lookOf({ text: [255, 0, 0, 255], background: [0, 0, 0, 0], border: [1, 2, 3] }), {
    color: 'rgba(255, 0, 0, 1.00)',
    background: 'rgba(0, 0, 0, 0.00)',
    'border-color': 'rgba(1, 2, 3, 1)',
  });
  assert.deepEqual(text.lookOf({}), { color: '#c8c8c8', background: 'rgba(0, 0, 0, 0.7)', 'border-color': 'transparent' });
  assert.equal(text.lookOf({ text: [1, 2] }).color, '#c8c8c8');
  assert.equal(text.lookOf({ text: [] }).color, '#c8c8c8');
  assert.equal(text.lookOf({ text: [10, 20, 30, 128] }).color, 'rgba(10, 20, 30, 0.50)');
});

test('font size classes follow the game range 18 to 45; no size is the game default 32', () => {
  const sizes = [18, 24, 25, 32, 33, 38, 39, 42, 43, 45].map((fontSize) => text.sizeClass({ fontSize }));
  assert.deepEqual(sizes, ['fs-xs', 'fs-xs', 'fs-sm', 'fs-sm', 'fs-md', 'fs-md', 'fs-lg', 'fs-lg', 'fs-xl', 'fs-xl']);
  assert.equal(text.sizeClass({}), 'fs-sm');
});

test('sound and color lists match the game', () => {
  assert.deepEqual(text.GAME_SOUNDS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  assert.ok(text.VOLUMES.includes(text.DEFAULT_VOLUME));
  assert.ok(text.VOLUMES.every((v) => v > 0 && v <= 300));
  assert.ok([...text.NAMED_SOUNDS].every((n) => text.GAME_SOUNDS.includes(n)));
  assert.deepEqual(Object.keys(text.GAME_COLORS).sort(), ['Blue', 'Brown', 'Cyan', 'Green', 'Grey', 'Orange', 'Pink', 'Purple', 'Red', 'White', 'Yellow']);
});

test('every color and shape used by the sample filter has a swatch and a symbol', () => {
  const styles = allTiers(buildView(parseFilter(SAMPLE))).map((t) => t.style);
  for (const s of styles) {
    if (s.effect) assert.ok(text.GAME_COLORS[s.effect.color], s.effect.color);
    if (s.minimap) {
      assert.ok(text.GAME_COLORS[s.minimap.color], s.minimap.color);
      assert.ok(SHAPE_PATHS[s.minimap.shape], s.minimap.shape);
    }
  }
});

// --- lootfilter-names ---

const named = (type, tier, thresholds = []) => names.tierWords({ type, tier, thresholds });
const details = (type, tier, thresholds) => names.tierDetails({ type, tier, thresholds }).map((w) => [w.key.replace('lf.d.', ''), ...Object.values(w.params ?? {})]);
const at = (key, op, value) => ({ key, op, value });

test('tier names in words: letters, amounts, numbers and known rules', () => {
  assert.deepEqual(named('currency', 's'), { key: 'lf.n.letter', params: { n: 'S' } });
  assert.deepEqual(named('currency', 'exhide'), { key: 'lf.n.rest' });
  assert.deepEqual(named('uniques', 't2'), { key: 'lf.n.tier', params: { n: '2' } });
  assert.deepEqual(named('rr', 't1_top'), { key: 'lf.n.tier', params: { n: '1' } });
  assert.deepEqual(named('endgame->normalcraft->economy', 'group2t1'), { key: 'lf.n.tier', params: { n: '1' } });
  assert.deepEqual(named('ut->rare', 'gear5a'), { key: 'lf.n.gearRank', params: { n: 'A' } });
  assert.deepEqual(named('leveling->rare->armours', 'arev'), { key: 'lf.n.def.arev', params: { n: 'AREV' } });
  assert.deepEqual(named('leveling->rare->weapons', 'onehandmaces'), { key: 'craft.class.One_Hand_Maces' });
  assert.equal(named('endgame->conditionalhiders->rare', 'evhider').key, 'lf.n.def.ev');
  assert.equal(named('conditionalhide', 'idhider').key, 'lf.n.identifiedRares');
});

test('amounts are read from the rule, not from the tier name', () => {
  assert.deepEqual(named('gold', 'stack3', [at('StackSize', '>=', 7000)]), { key: 'lf.n.amount', params: { n: 7000 } });
  assert.deepEqual(named('gold', 'stack3', [at('StackSize', '>', 499)]), { key: 'lf.n.amount', params: { n: 500 } });
  assert.deepEqual(named('currency->splinter', 't5'), { key: 'lf.n.anyAmount' });
});

test('a tier the app does not know has no name in words', () => {
  for (const [type, tier] of [['brand-new', 'x1'], ['currency', 't9'], ['__proto__', 'constructor'], ['', '']]) assert.equal(named(type, tier), null, `${type}|${tier}`);
});

test('details tell apart tiers with the same name', () => {
  assert.deepEqual(details('rr', 't2_a1', [at('ItemLevel', '>=', 70), at('ItemLevel', '<=', 84)]), [['rare'], ['ilvlRange', 70, 84]]);
  assert.deepEqual(details('rr->jewellery', 't1', [at('ItemLevel', '>=', 65)]), [['rare']]);
  assert.deepEqual(details('ut->magic', 'gear5a', [at('UnidentifiedItemTier', '>=', 5), at('AreaLevel', '>=', 65)]), [['magic'], ['tierFrom', 5]]);
  assert.deepEqual(details('gems->uncut', 'spirit19', [at('GemLevel', '=', 19)]), [['level', 19]]);
  assert.deepEqual(details('gems->uncut', 'skillcampaign', [at('AreaLevel', '<=', 64)]), [['campaign']]);
  assert.deepEqual(details('gems->uncut', 'otherskilleg', [at('AreaLevel', '>=', 65)]), [['endgame']]);
  assert.deepEqual(details('leveling->magic->remaining', 'act2', [at('AreaLevel', '>=', 16), at('AreaLevel', '<=', 24)]), [['magic'], ['areaRange', 16, 24]]);
  assert.deepEqual(details('leveling->progressivehide', 'normal1', [at('DropLevel', '<', 8), at('AreaLevel', '>=', 22)]), [['dropTo', 7], ['areaFrom', 22]]);
  assert.deepEqual(details('endgame->salvagable', 'socketsothers', [at('Sockets', '>', 0), at('UnidentifiedItemTier', '<=', 2)]), [['normalMagic'], ['socketsFrom', 1]]);
  assert.deepEqual(details('waystones', 'waystone_t15', [at('WaystoneTier', '=', 15)]), []);
  assert.deepEqual(details('currency', 's', []), []);
});

test('a tier of the hiding list only says "hides" when it hides', () => {
  const note = (visibility) => names.tierDetails({ type: 'hidelayer', tier: 'outdatedlevelflaska', thresholds: [], visibility }).map((w) => w.key);
  assert.deepEqual(note('Hide'), ['lf.d.hides']);
  assert.deepEqual(note('Show'), []);
});

test('every tier name and detail exists in both languages', () => {
  const src = fs.readFileSync(path.join(root, 'renderer/src/web/lootfilter/lootfilter-names.ts'), 'utf8');
  const keys = [...src.matchAll(/^ {2}\['[^']*', \/.+\/, '([^']+)'\],$/gm)].map((m) => m[1]);
  const notes = [...src.matchAll(/^ {2}\['[^']+', '([a-z]\w*)'\],$/gm)].map((m) => m[1]);
  assert.ok(keys.length > 100 && notes.length > 10, 'names not read from the source');
  for (const k of keys) for (const x of k === 'def.*' ? ['ar', 'ev', 'es', 'arev', 'ares', 'eves'].map((d) => 'def.' + d) : [k]) hasKey('lf.n.' + x);
  for (const k of notes) hasKey('lf.d.' + k);
  for (const m of src.matchAll(/^ {2}\['\w+', '([A-Z]\w+)'\],$/gm)) hasKey('craft.class.' + m[1]);
  for (const k of ['letter', 'amount', 'tier']) hasKey('lf.n.' + k);
  for (const k of ['tier', 'level', 'ilvl']) for (const side of ['', 'From', 'Range']) hasKey(`lf.d.${k}${side}`);
  for (const k of ['qualityFrom', 'socketsFrom', 'dropTo', 'campaign', 'endgame', 'areaTo', 'areaFrom', 'areaRange']) hasKey('lf.d.' + k);
});

test('sub list label: empty for a category with a single list and for unknown kinds', () => {
  assert.equal(subLabelKey('currency'), '');
  assert.equal(subLabelKey('gold'), '');
  assert.equal(subLabelKey('rr'), 'lf.sub.gear');
  assert.equal(subLabelKey('brand-new'), '');
});

// --- lootfilter-text: change and situation sentences ---

test('change sentences for every kind of change', () => {
  const target = { type: 'currency', tier: 't1' };
  const d = (raw) => text.describeIntent(raw);
  assert.deepEqual(d({ type: 'set-visibility', target, visibility: 'Hide' }), { key: 'lf.chg.hide', params: {} });
  assert.deepEqual(d({ type: 'set-visibility', target, visibility: 'Show' }), { key: 'lf.chg.show', params: {} });
  assert.deepEqual(d({ type: 'set-visibility', target, visibility: 'Minimal' }), { key: 'lf.chg.show', params: {} });
  assert.equal(d({ type: 'set-enabled', target, enabled: true }).key, 'lf.chg.on');
  assert.equal(d({ type: 'set-enabled', target, enabled: false }).key, 'lf.chg.off');
  assert.deepEqual(d({ type: 'move-base', target, from: 't2', base: 'Chaos Orb' }), { key: 'lf.saidMove', params: {} });
  assert.equal(d({ type: 'remove-base', target, base: 'Orbe do Caos' }).key, 'lf.saidRemove');
  assert.equal(d({ type: 'add-base', target, base: 'Orbe do Caos' }).key, 'lf.saidAdd');
  assert.deepEqual(d({ type: 'set-threshold', target, condition: 'StackSize', operator: '>=', value: 5 }), {
    key: 'lf.chg.threshold',
    params: { cond: 'StackSize', op: '>=', value: '5' },
  });
  assert.deepEqual(d({ type: 'set-sound', target, sound: null }), { key: 'lf.chg.soundOff', params: {} });
  assert.deepEqual(d({ type: 'set-sound', target, sound: { kind: 'game', id: 6, volume: 300 } }), { key: 'lf.chg.soundGame', params: { n: '6', vol: '300' } });
  assert.deepEqual(d({ type: 'set-sound', target, sound: { kind: 'custom', file: 'alerta é.mp3', volume: 0 } }), { key: 'lf.chg.soundCustom', params: { file: 'alerta é.mp3', vol: '0' } });
});

test('look changes: switching a beam or icon off reads as off, other actions fall back to "look"', () => {
  const k = (action, values) => text.describeIntent({ type: 'set-action', target: { type: 'a', tier: 'b' }, action, values }).key;
  assert.equal(k('SetTextColor', ['1', '2', '3']), 'lf.chg.textColor');
  assert.equal(k('SetBorderColor', ['1', '2', '3']), 'lf.chg.borderColor');
  assert.equal(k('SetBackgroundColor', ['1', '2', '3']), 'lf.chg.backgroundColor');
  assert.equal(k('SetFontSize', ['40']), 'lf.chg.fontSize');
  assert.equal(k('SetFontSize', []), 'lf.chg.look');
  assert.equal(k('PlayEffect', ['None']), 'lf.chg.beamOff');
  assert.equal(k('PlayEffect', []), 'lf.chg.beamOff');
  assert.equal(k('PlayEffect', ['Red', 'Temp']), 'lf.chg.beam');
  assert.equal(k('MinimapIcon', ['-1']), 'lf.chg.iconOff');
  assert.equal(k('MinimapIcon', []), 'lf.chg.iconOff');
  assert.equal(k('MinimapIcon', ['0', 'Red', 'Star']), 'lf.chg.icon');
  assert.equal(k('DisableDropSound', []), 'lf.chg.look');
  assert.equal(text.describeIntent({ type: 'set-action', target: { type: 'a', tier: 'b' }, action: 'SetTextColor', values: [] }).params.value, '');
});

test('situations: area and stack limits, with the campaign shown by name', () => {
  const s = (key, op, value) => text.situationOf({ key, op, value });
  assert.deepEqual(s('AreaLevel', '<=', 64), { key: 'lf.ov.campaign', n: 64 });
  assert.deepEqual(s('AreaLevel', '<', 65), { key: 'lf.ov.campaign', n: 64 });
  assert.deepEqual(s('AreaLevel', '<=', 65), { key: 'lf.ov.areaUpTo', n: 65 });
  assert.deepEqual(s('AreaLevel', '<', 14), { key: 'lf.ov.areaUpTo', n: 13 });
  assert.deepEqual(s('AreaLevel', '>=', 65), { key: 'lf.ov.areaFrom', n: 65 });
  assert.deepEqual(s('AreaLevel', '>', 64), { key: 'lf.ov.areaFrom', n: 65 });
  assert.deepEqual(s('AreaLevel', '=', 70), { key: 'lf.ov.areaExact', n: 70 });
  assert.deepEqual(s('AreaLevel', '==', 70), { key: 'lf.ov.areaExact', n: 70 });
  assert.deepEqual(s('StackSize', '>=', 500), { key: 'lf.ov.stackFrom', n: 500 });
  assert.deepEqual(s('StackSize', '<', 10), { key: 'lf.ov.stackUpTo', n: 9 });
  assert.deepEqual(s('StackSize', '=', 1), { key: 'lf.ov.stackExact', n: 1 });
  // A stack of up to 64 is not the campaign.
  assert.deepEqual(s('StackSize', '<=', 64), { key: 'lf.ov.stackUpTo', n: 64 });
});

// "Not equal" (`!=`, `!`) must not read as "exactly", the opposite of the rule.
test('situations: "AreaLevel != 68" is not described as "in level 68 areas"', () => {
  assert.deepEqual(text.situationOf({ key: 'AreaLevel', op: '!=', value: 68 }), { key: 'lf.ov.areaNot', n: 68 });
  assert.deepEqual(text.situationOf({ key: 'StackSize', op: '!', value: 1 }), { key: 'lf.ov.stackNot', n: 1 });
});

test('every sentence key the Loot Filter text helpers produce exists in both languages', () => {
  const target = { type: 'a', tier: 'b' };
  const intents = [
    { type: 'set-visibility', target, visibility: 'Hide' },
    { type: 'set-visibility', target, visibility: 'Show' },
    { type: 'set-enabled', target, enabled: true },
    { type: 'set-enabled', target, enabled: false },
    { type: 'move-base', target, from: 'c', base: 'X' },
    { type: 'remove-base', target, base: 'X' },
    { type: 'add-base', target, base: 'X' },
    { type: 'set-threshold', target, condition: 'StackSize', operator: '>=', value: 1 },
    { type: 'set-sound', target, sound: null },
    { type: 'set-sound', target, sound: { kind: 'game', id: 1, volume: 1 } },
    { type: 'set-sound', target, sound: { kind: 'custom', file: 'a.mp3', volume: 1 } },
    ...['SetTextColor', 'SetBorderColor', 'SetBackgroundColor', 'SetFontSize', 'PlayEffect', 'MinimapIcon', 'Other'].flatMap((action) => [
      { type: 'set-action', target, action, values: [] },
      { type: 'set-action', target, action, values: ['1'] },
    ]),
  ];
  for (const i of intents) hasKey(text.describeIntent(i).key);
  for (const key of ['AreaLevel', 'StackSize']) for (const op of ['<', '<=', '>', '>=', '=', '!=']) hasKey(text.situationOf({ key, op, value: 65 }).key);
  hasKey(text.situationOf({ key: 'AreaLevel', op: '<=', value: 64 }).key);
});

// --- lootfilter-groups ---

test('the sample filter is grouped in screen order, every tier exactly once', () => {
  const view = buildView(parseFilter(SAMPLE));
  const groups = buildGroups(view);
  assert.deepEqual(groups.map((g) => g.id), ['currency', 'uniques', 'gold', 'misc']);
  const placed = groups.flatMap((g) => g.tiers);
  assert.equal(placed.length, allTiers(view).length);
  assert.deepEqual(new Set(placed.map(text.tierId)).size, placed.length);
  const currency = groups[0];
  assert.deepEqual(currency.tiers.map((t) => t.tier), ['t1', 't2', 't3', 'trash']);
  assert.deepEqual([currency.label, currency.section, currency.icon, currency.types], ['lf.cat.currency', 'lf.sec.rewards', 'coins', ['currency']]);
  assert.deepEqual(groups[2].tiers.map((t) => t.tier), ['stack2', 'any']);
});

test('a kind the app does not know goes to "other", shown by its own name', () => {
  const misc = groupsOf(SAMPLE).find((g) => g.id === 'misc');
  assert.deepEqual(misc.subs.map((s) => [s.id, s.label, s.text]), [['raw:decorators->rare', '', 'decorators->rare']]);
  assert.deepEqual(misc.subs[0].tiers.map((t) => [t.tier, t.enabled]), [['border', true], ['large', false]]);
  assert.equal(groupLabelKey('decorators->rare'), 'lf.cat.misc');
  assert.equal(groupLabelKey('brand-new-league->t1'), 'lf.cat.misc');
});

test('every $type rule puts its own type, and anything under it, where the rule says', () => {
  assert.ok(RULE_TYPES.length >= 50, 'rules not read from the source');
  for (const { type, group, sub } of RULE_TYPES) {
    for (const t of [type, type + '->deeper->tier']) {
      const groups = buildGroups(viewOf([fakeTier(t, 'x', 0)]));
      // A more specific rule may claim the deeper type; only the exact one must land on its own rule when it comes first.
      const first = RULE_TYPES.find((r) => t === r.type || t.startsWith(r.type + '->'));
      assert.equal(groups.length, 1);
      assert.equal(groups[0].id, first.group, t);
      assert.equal(groups[0].subs[0].id, first.sub, t);
      if (t === type) assert.deepEqual([first.group, first.sub], [group, sub], `rule for "${type}" is hidden by an earlier one`);
    }
  }
});

test('prefixes only match whole steps: "currency->splinterx" is currency, not splinters', () => {
  const place = (type) => {
    const g = buildGroups(viewOf([fakeTier(type, 't', 0)]))[0];
    return `${g.id}/${g.subs[0].id}`;
  };
  assert.equal(place('currency->splinter'), 'maps/splinters');
  assert.equal(place('currency->splinterx'), 'currency/main');
  assert.equal(place('exoticmods'), 'rares/exceptional');
  assert.equal(place('exoticbases'), 'misc/special');
  assert.equal(place('rrx'), 'misc/raw:rrx');
  assert.equal(place('endgame->unknown'), 'misc/raw:endgame->unknown');
});

test('known sub groups keep their screen order, unknown ones come after, tiers keep file order', () => {
  const tiers = [fakeTier('maps-new', 'a', 9), fakeTier('fragments', 'f', 5), fakeTier('waystones', 'w2', 4), fakeTier('miscmapitemsextra', 'k', 1), fakeTier('waystones', 'w1', 2)];
  const [maps] = buildGroups(viewOf(tiers)).filter((g) => g.id === 'maps');
  assert.deepEqual(maps.subs.map((s) => s.id), ['waystones', 'fragments', 'keys']);
  assert.deepEqual(maps.tiers.map((t) => t.tier), ['w1', 'w2', 'f', 'k']);
  const misc = buildGroups(viewOf(tiers)).find((g) => g.id === 'misc');
  assert.deepEqual(misc.subs.map((s) => s.id), ['raw:maps-new']);
});

test('group lists do not change the view they were built from', () => {
  const view = buildView(parseFilter(SAMPLE));
  const before = JSON.stringify(view);
  buildGroups(view);
  buildGroups(view);
  assert.equal(JSON.stringify(view), before);
  assert.deepEqual(buildGroups(view), buildGroups(view));
});

test('type names like __proto__ or constructor are just unknown kinds', () => {
  const groups = buildGroups(viewOf([fakeTier('__proto__', 'a', 0), fakeTier('constructor', 'b', 1), fakeTier('toString->x', 'c', 2)]));
  assert.deepEqual(groups.map((g) => g.id), ['misc']);
  assert.deepEqual(groups[0].subs.map((s) => s.text), ['__proto__', 'constructor', 'toString->x']);
  assert.equal({}.tiers, undefined);
});

test('every group, sub group and section label exists in both languages', () => {
  const tiers = RULE_TYPES.map((r, i) => fakeTier(r.type, 't', i));
  for (const g of buildGroups(viewOf(tiers))) {
    hasKey(g.label);
    hasKey(g.section);
    for (const s of g.subs) if (s.label) hasKey(s.label);
  }
});

test('empty, blank and comment-only filters give no groups', () => {
  for (const f of ['', '\n\n', '\r\n', '# só um comentário\r\n# outra linha, sem regra\r\n']) {
    const view = buildView(parseFilter(f));
    assert.deepEqual(buildGroups(view), [], JSON.stringify(f));
  }
  assert.deepEqual(overridesFor([]), []);
  // A switched-off block is still a tier the player can switch on.
  assert.deepEqual(groupsOf('#Show # $type->currency $tier->x\n#\tBaseType == "Chaos Orb"\n')[0].tiers.map((t) => t.enabled), [false]);
});

test('Windows line endings give the same groups and notes as Unix ones', () => {
  assert.deepEqual(groupsOf(CRLF), groupsOf(SAMPLE));
  assert.deepEqual(overridesFor(parseFilter(CRLF).blocks), overridesFor(parseFilter(SAMPLE).blocks));
});

// --- earlier-rule notes (filter-overrides) ---

const PT_FILTER = [
  '# Filtro de teste em português: comentários e nomes com acento',
  'Show # $type->moedas->campanha $tier->ótimo',
  '\tClass == "Stackable Currency"',
  '\tBaseType == "Orbe do Caos" "Orbe Régio"',
  '\tAreaLevel <= 64',
  '',
  'Show # $type->moedas $tier->nível1 # comentário no fim',
  '\tClass == "Stackable Currency"',
  '\tBaseType == "Orbe do Caos" "Orbe Divino"',
  '\tSetTextColor 255 0 0',
  '',
].join('\n');

test('Portuguese names, accents and comments: tiers, bases and notes are read', () => {
  const view = buildView(parseFilter(PT_FILTER));
  const tiers = allTiers(view);
  assert.deepEqual(tiers.map((t) => [t.type, t.tier]), [['moedas->campanha', 'ótimo'], ['moedas', 'nível1']]);
  assert.deepEqual(tiers[1].bases, ['Orbe do Caos', 'Orbe Divino']);
  assert.deepEqual(tiers[1].overrides, [{ type: 'moedas->campanha', tier: 'ótimo', visibility: 'Show', bases: ['Orbe do Caos'], when: [{ key: 'AreaLevel', op: '<=', value: 64 }] }]);
  assert.equal(text.tierName(tiers[0].type, tiers[0].tier), 'campanha › ótimo');
  assert.equal(serializeFilter(parseFilter(PT_FILTER)), PT_FILTER);
});

test('notes are the same when computed twice and never change the parsed blocks', () => {
  const blocks = parseFilter(SAMPLE).blocks;
  const snapshot = JSON.stringify(blocks);
  const a = overridesFor(blocks);
  const b = overridesFor(blocks);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.equal(JSON.stringify(blocks), snapshot);
  assert.equal(a.length, blocks.length);
});

test('a later gold tier is a ladder, not an earlier rule; the decorator with Continue takes nothing', () => {
  const tiers = allTiers(buildView(parseFilter(SAMPLE)));
  assert.ok(tiers.every((t) => t.overrides === undefined), JSON.stringify(tiers.filter((t) => t.overrides)));
});

// The earlier rule's `!=` condition stays in `when` and must be worded as "not".
test('an earlier "AreaLevel != 68" rule is not reported as "in level 68 areas"', () => {
  const f = `Show # $type->special $tier->notat68
	BaseType == "Chaos Orb"
	AreaLevel != 68

Show # $type->currency $tier->t1
	BaseType == "Chaos Orb"
`;
  const t1 = allTiers(buildView(parseFilter(f))).find((t) => t.tier === 't1');
  const words = (t1.overrides ?? []).flatMap((o) => o.when.map(text.situationOf));
  assert.ok(!words.some((w) => w.key === 'lf.ov.areaExact' && w.n === 68), JSON.stringify(t1.overrides));
});

// Applying the same change a second time must leave the file as the first time did.
const TARGET = { type: 'currency', tier: 't2' };
const CHANGES = [
  { type: 'set-visibility', target: TARGET, visibility: 'Hide' },
  { type: 'set-enabled', target: TARGET, enabled: false },
  { type: 'move-base', target: TARGET, from: 't3', base: 'Regal Orb' },
  { type: 'remove-base', target: TARGET, base: 'Chaos Orb' },
  { type: 'add-base', target: TARGET, base: 'Orbe do Caos' },
  { type: 'set-threshold', target: { type: 'gold', tier: 'stack2' }, condition: 'StackSize', operator: '>=', value: 1000 },
  { type: 'set-action', target: TARGET, action: 'SetFontSize', values: ['40'] },
  { type: 'set-action', target: TARGET, action: 'PlayEffect', values: ['Blue', 'Temp'] },
  { type: 'set-action', target: TARGET, action: 'MinimapIcon', values: ['-1'] },
  { type: 'set-sound', target: TARGET, sound: { kind: 'game', id: 3, volume: 200 } },
  { type: 'set-sound', target: TARGET, sound: { kind: 'custom', file: 'alerta.mp3', volume: 100 } },
  { type: 'set-sound', target: TARGET, sound: null },
];

for (const [label, source] of [
  ['LF', SAMPLE],
  ['CRLF', CRLF],
]) {
  test(`every change applied twice gives the same file as once (${label})`, () => {
    for (const raw of CHANGES) {
      const i = intent(raw);
      const once = applyIntents(parseFilter(source), [i]);
      assert.deepEqual(once.unresolved, [], `${raw.type} did not apply`);
      const twice = applyIntents(once.filter, [i]);
      assert.equal(serializeFilter(twice.filter), serializeFilter(once.filter), `${raw.type} ${JSON.stringify(raw.values ?? raw.sound ?? '')}`);
      assert.deepEqual(overridesFor(twice.filter.blocks), overridesFor(once.filter.blocks));
    }
  });
}

test('all changes together, applied twice, give the same file as once', () => {
  const list = CHANGES.slice(0, 2).concat(CHANGES.slice(6)).map(intent);
  const once = serializeFilter(applyIntents(parseFilter(SAMPLE), list).filter);
  const twice = serializeFilter(applyIntents(parseFilter(once), list).filter);
  assert.equal(twice, once);
});

test('changes to a Windows filter keep Windows line endings on every line', () => {
  for (const raw of CHANGES) {
    const out = serializeFilter(applyIntents(parseFilter(CRLF), [intent(raw)]).filter);
    assert.equal(/(^|[^\r])\n/.test(out), false, `${raw.type}: a bare \\n was written`);
  }
});

test('a change to a tier the filter does not have is reported, the file stays the same', () => {
  const r = applyIntents(parseFilter(SAMPLE), [intent({ type: 'set-visibility', target: { type: 'nope', tier: 'x' }, visibility: 'Hide' })]);
  assert.equal(r.unresolved[0].reason, 'tier-missing');
  assert.equal(serializeFilter(r.filter), SAMPLE);
  const empty = applyIntents(parseFilter(''), [intent({ type: 'set-visibility', target: TARGET, visibility: 'Hide' })]);
  assert.equal(serializeFilter(empty.filter), '');
  assert.equal(empty.unresolved.length, 1);
});

// --- custom sounds next to the filter (alert-sounds) ---

const soundDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-sounds-'));
for (const f of ['b.mp3', 'A.wav', 'alerta é.ogg', 'notes.txt', '.hidden.mp3', 'song.MP3']) fs.writeFileSync(path.join(soundDir, f), 'x');
fs.mkdirSync(path.join(soundDir, 'folder.mp3'));

test('custom sounds: only sound files, sorted, no folders or hidden files', () => {
  assert.deepEqual(sounds.listCustom(soundDir), ['A.wav', 'alerta é.ogg', 'b.mp3', 'song.MP3']);
  assert.deepEqual(sounds.listCustom(''), []);
  assert.deepEqual(sounds.listCustom(null), []);
  assert.deepEqual(sounds.listCustom(path.join(soundDir, 'missing')), []);
  assert.deepEqual(sounds.listCustom(path.join(soundDir, 'b.mp3')), []);
});

test('custom sounds: read by name (any case), with the right type', () => {
  const r = sounds.customSound(soundDir, 'SONG.mp3');
  assert.equal(r.mime, 'audio/mpeg');
  assert.equal(r.data.toString(), 'x');
  assert.equal(sounds.customSound(soundDir, 'alerta é.ogg').mime, 'audio/ogg');
  assert.equal(sounds.customSound(soundDir, 'a.wav').mime, 'audio/wav');
});

test('custom sounds: paths, other files and missing files are refused', () => {
  for (const f of ['../b.mp3', '..\\b.mp3', 'C:\\x\\b.mp3', '/etc/b.mp3', 'notes.txt', '.hidden.mp3', ' b.mp3', '', null, 5, 'folder.mp3/..'])
    assert.equal(sounds.customSound(soundDir, f).error, 'invalid', String(f));
  assert.equal(sounds.customSound(soundDir, 'folder.mp3').error, 'sound-missing');
  assert.equal(sounds.customSound(soundDir, 'nope.mp3').error, 'sound-missing');
  assert.equal(sounds.customSound('', 'b.mp3').error, 'invalid');
});

test('custom sounds: files over 10 MB are refused without being read', () => {
  const big = path.join(soundDir, 'big.wav');
  const fd = fs.openSync(big, 'w');
  fs.ftruncateSync(fd, 10 * 1024 * 1024 + 1);
  fs.closeSync(fd);
  assert.equal(sounds.customSound(soundDir, 'big.wav').error, 'sound-too-big');
  fs.rmSync(big);
});

test('game sounds: only 1 to 16 are accepted, checked before the game folder is looked for', async () => {
  for (const id of [0, 17, -1, 1.5, '3', null, undefined, NaN]) assert.deepEqual(await sounds.gameSound(id), { error: 'invalid' }, String(id));
});

const listTier = (tier, bases, more = {}) => ({ ...fakeTier('cur', tier, 0), bases, exactBases: true, ...more });

test('an item is only offered to tiers that are on, can be edited and list names', () => {
  const from = listTier('a', ['Orb']);
  const targets = (list, base = 'Orb') => list.filter((t) => items.takesItem(t, from, base)).map((t) => t.tier);
  const all = [from, listTier('on', ['X']), listTier('off', ['X'], { enabled: false }), listTier('locked', ['X'], { editable: false }), listTier('rules', [])];
  assert.deepEqual(targets(all), ['on']);
  // Part of a name never matches in a tier of whole names.
  assert.deepEqual(targets([listTier('exact', ['X']), listTier('part', ['Big '], { exactBases: false })], 'Omen '), ['part']);
});

test('an item the player took out can still be added again', () => {
  const taken = { type: 'remove-base', target: { type: 'cur', tier: 'a' }, base: 'Gone Orb' };
  const known = items.knownItems([listTier('a', ['Orb'])], [taken, { type: 'set-visibility', target: { type: 'cur', tier: 'a' }, visibility: 'Hide' }]);
  assert.deepEqual([...known.get('cur')], ['Orb', 'Gone Orb']);
});

test('adding an item back undoes what the player did to it in that tier', () => {
  const [a, b, c] = [listTier('a', ['X']), listTier('b', ['Orb']), listTier('c', ['Orb'])];
  const holder = (intents) => items.holderFor(a, 'Orb', [a, b, c], intents)?.tier ?? null;
  assert.equal(holder([]), 'b');
  assert.equal(holder([{ type: 'remove-base', target: { type: 'cur', tier: 'a' }, base: 'Orb' }]), null);
  assert.equal(holder([{ type: 'move-base', target: { type: 'cur', tier: 'c' }, from: 'a', base: 'Orb' }]), 'c');
});

await Promise.all(pending);
fs.rmSync(soundDir, { recursive: true, force: true });
console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Filtro de itens (textos e grupos): ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
