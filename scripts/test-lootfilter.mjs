// Usage: npm run test:lootfilter
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseFilter, serializeFilter, stripOnlineHeader, findTier } = require('../main/src/lootfilter/filter-parser.cjs');
const { applyIntents, validateIntent } = require('../main/src/lootfilter/filter-intents.cjs');
const { buildView } = require('../main/src/lootfilter/filter-view.cjs');
const { readHeader, listOnlineFilters } = require('../main/src/lootfilter/filter-paths.cjs');

let errors = 0;
let checked = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`);
  }
};

const root = path.resolve(import.meta.dirname, '..');
const SAMPLE = fs.readFileSync(path.join(root, 'scripts/fixtures/lootfilter-sample.filter'), 'utf8');
const sample = () => parseFilter(SAMPLE);
const blockText = (filter, type, tier) => {
  const i = findTier(filter, type, tier);
  assert.ok(i >= 0, `tier ${type}/${tier} not found`);
  return filter.chunks[i].lines.map((l) => l.text).join('\n');
};
const changedLines = (a, b) => {
  const x = a.split('\n');
  const y = b.split('\n');
  return x.filter((line, i) => line !== y[i]);
};
const intent = (raw) => {
  const v = validateIntent(raw);
  assert.ok(v, `intent rejected: ${JSON.stringify(raw)}`);
  return v;
};

test('sample is written back byte for byte', () => {
  assert.equal(serializeFilter(sample()), SAMPLE);
});

test('CRLF and mixed line endings are kept', () => {
  const crlf = SAMPLE.replace(/\n/g, '\r\n');
  assert.equal(serializeFilter(parseFilter(crlf)), crlf);
  const mixed = SAMPLE.split('\n').map((l, i) => l + (i % 3 ? '\r\n' : '\n')).join('');
  assert.equal(serializeFilter(parseFilter(mixed)), mixed);
  const noFinalBreak = SAMPLE.trimEnd();
  assert.equal(serializeFilter(parseFilter(noFinalBreak)), noFinalBreak);
});

test('real filters on this computer are written back byte for byte (skipped when absent)', () => {
  const dirs = [
    [path.resolve(root, '../_referencia/neversink-poe2'), (name) => name.endsWith('.filter')],
    [path.join(os.homedir(), 'Documents/My Games/Path of Exile 2/OnlineFilters'), () => true],
  ];
  for (const [dir, wanted] of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (!fs.statSync(file).isFile() || !wanted(name)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const parsed = parseFilter(text);
      assert.equal(serializeFilter(parsed), text, `changed: ${name}`);
      assert.ok(parsed.blocks.length > 100, `few blocks in ${name}`);
    }
  }
});

test('blocks, tags, disabled blocks and visibility are read', () => {
  const f = sample();
  const tagged = f.blocks.filter((b) => b.tag);
  assert.equal(tagged.length, 9);
  assert.equal(f.blocks.length, 10);
  const large = f.chunks[findTier(f, 'decorators->rare', 'large')];
  assert.equal(large.enabled, false);
  assert.equal(large.visibility, 'Show');
  assert.equal(f.chunks[findTier(f, 'currency', 'trash')].visibility, 'Hide');
  const t1 = f.chunks[findTier(f, 'currency', 't1')];
  const bt = t1.conditions.find((c) => c.key === 'BaseType');
  assert.deepEqual(bt, { key: 'BaseType', op: '==', values: ['Divine Orb', 'Mirror of Kalandra'], line: bt.line });
  assert.ok(t1.actions.some((a) => a.key === 'MinimapIcon' && a.values.join(' ') === '0 Red Star'));
});

// The game refuses /itemfilter for a local file that still carries the online header (confirmed in game).
test('the local copy loses the online filter header and nothing else', () => {
  const out = serializeFilter(stripOnlineHeader(sample()));
  assert.equal(out, SAMPLE.split('\n').slice(4).join('\n'));
  assert.ok(out.startsWith('#=====') && !/^#(name|realm|version):/m.test(out));
});

test('online header removal keeps a byte order mark and leaves other filters alone', () => {
  const bom = '﻿#Online Item Filter\n#name:Old\n#hash:abc\n# my filter\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(bom))), '﻿# my filter\nShow\n\tSetFontSize 30\n');
  const plain = '# my filter\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(plain))), plain);
  const onlyHeader = '#name:Old\nShow\n\tSetFontSize 30\n';
  assert.equal(serializeFilter(stripOnlineHeader(parseFilter(onlyHeader))), 'Show\n\tSetFontSize 30\n');
});

test('hiding a tier changes only its first line', () => {
  const { filter, unresolved } = applyIntents(sample(), [intent({ type: 'set-visibility', target: { type: 'currency', tier: 't3' }, visibility: 'Hide' })]);
  assert.equal(unresolved.length, 0);
  const out = serializeFilter(filter);
  assert.deepEqual(changedLines(out, SAMPLE), ['Hide # $type->currency $tier->t3 !currency_t3']);
});

test('the original filter is never changed', () => {
  const f = sample();
  applyIntents(f, [intent({ type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' })]);
  assert.equal(serializeFilter(f), SAMPLE);
});

test('moving a base between tiers', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't2'), /\tBaseType == "Exalted Orb"$/m);
  assert.match(blockText(filter, 'currency', 't1'), /\tBaseType == "Divine Orb" "Mirror of Kalandra" "Chaos Orb"$/m);
});

test('moving a base that the new version already put in another tier', () => {
  const moved = SAMPLE.replace('"Exalted Orb" "Chaos Orb"', '"Exalted Orb"').replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(moved), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
  assert.match(blockText(filter, 'currency', 't1'), /"Chaos Orb"/);
});

test('moving a base never duplicates it', () => {
  const { filter } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Divine Orb' }),
  ]);
  assert.equal((blockText(filter, 'currency', 't1').match(/Divine Orb/g) || []).length, 1);
});

test('removing the last base switches the block off instead of leaving it empty', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'remove-base', target: { type: 'currency', tier: 'trash' }, base: 'Scroll of Wisdom' }),
  ]);
  assert.equal(unresolved.length, 0);
  const block = filter.chunks[findTier(filter, 'currency', 'trash')];
  assert.equal(block.enabled, false);
  assert.ok(block.lines.every((l) => l.text.startsWith('#')));
  // An empty active BaseType line would catch every item.
  assert.doesNotMatch(blockText(filter, 'currency', 'trash'), /Scroll of Wisdom/);
  assert.doesNotMatch(serializeFilter(filter), /^[ \t]*BaseType ==\s*$/m);
  const on = applyIntents(filter, [intent({ type: 'set-enabled', target: { type: 'currency', tier: 'trash' }, enabled: true })]);
  assert.equal(on.unresolved[0].reason, 'unsafe-block');
});

test('a switched-off block with any condition the game has can be switched on', () => {
  const lines = ['FracturedItem True', 'Fractured True', 'Synthesised False', 'SynthesisedItem False', 'Exceptional True', 'Vestigial True', 'Replica False', 'LinkedSockets >= 5', 'BaseDefencePercentile >= 80'];
  const text = `#Show # $type->rare $tier->extra\n${lines.map((l) => `#\t${l}\n`).join('')}`;
  const on = intent({ type: 'set-enabled', target: { type: 'rare', tier: 'extra' }, enabled: true });
  const { filter, unresolved } = applyIntents(parseFilter(text), [on]);
  assert.equal(unresolved.length, 0);
  assert.equal(serializeFilter(filter), text.replace(/^#/gm, ''));
  const unknown = applyIntents(parseFilter(text.replace('Replica', 'NotACondition')), [on]);
  assert.equal(unknown.unresolved[0].reason, 'unsafe-block');
});

test('a base moved back to a tier that was emptied switches it on again', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't3' }, from: 'trash', base: 'Scroll of Wisdom' }),
    intent({ type: 'move-base', target: { type: 'currency', tier: 'trash' }, from: 't3', base: 'Scroll of Wisdom' }),
  ]);
  assert.equal(unresolved.length, 0);
  const trash = filter.chunks[findTier(filter, 'currency', 'trash')];
  assert.equal(trash.enabled, true);
  assert.match(blockText(filter, 'currency', 'trash'), /^\tBaseType == "Scroll of Wisdom"$/m);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Scroll of Wisdom/);
});

test('switched-off tiers do not count as where a base is', () => {
  const text = SAMPLE.replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(text), [
    intent({ type: 'set-enabled', target: { type: 'currency', tier: 't2' }, enabled: false }),
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 'missing', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
});

test('an item listed in two tiers after an update leaves the first one (the one the game uses)', () => {
  const text = SAMPLE.replace('"Exalted Orb" "Chaos Orb"', '"Exalted Orb"')
    .replace('"Regal Orb"', '"Regal Orb" "Chaos Orb"')
    .replace('BaseType == "Scroll of Wisdom"', 'BaseType == "Scroll of Wisdom" "Chaos Orb"');
  const { filter, unresolved } = applyIntents(parseFilter(text), [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't1' }, from: 't2', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't1'), /"Chaos Orb"/);
  assert.doesNotMatch(blockText(filter, 'currency', 't3'), /Chaos Orb/);
  assert.match(blockText(filter, 'currency', 'trash'), /"Chaos Orb"/);
});

test('moving an item back to its own tier changes nothing, even with a copy in a hiding tier', () => {
  const base = parseFilter(SAMPLE.replace('BaseType == "Scroll of Wisdom"', 'BaseType == "Scroll of Wisdom" "Chaos Orb"'));
  const { filter, unresolved } = applyIntents(base, [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't2' }, from: 't1', base: 'Chaos Orb' }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.equal(serializeFilter(filter), serializeFilter(base));
});

test('an item in two tiers with different conditions is not guessed', () => {
  const text = [
    'Show # $type->cur $tier->low',
    '\tAreaLevel <= 30',
    '\tBaseType == "Orb A" "Orb B"',
    '',
    'Show # $type->cur $tier->high',
    '\tBaseType == "Orb A" "Orb C"',
    '',
    'Show # $type->cur $tier->top',
    '\tBaseType == "Orb D"',
    '',
  ].join('\n');
  const r = applyIntents(parseFilter(text), [intent({ type: 'move-base', target: { type: 'cur', tier: 'top' }, from: 'gone', base: 'Orb A' })]);
  assert.equal(r.unresolved.length, 1);
  assert.equal(r.unresolved[0].reason, 'ambiguous');
});

test('blocks broken by a comment or blank line in the middle are never edited', () => {
  const broken = [
    'Show # $type->a $tier->t1',
    '\tClass "X"',
    '#\tBaseType "Y"',
    '\tSetFontSize 40',
    '',
    'Show # $type->a $tier->t2',
    '\tBaseType == "Z"',
    '',
    '\tSetFontSize 30',
    '',
    'Show # $type->a $tier->t3',
    '\tBaseType == "W"',
    '',
  ].join('\n');
  const f = parseFilter(broken);
  assert.equal(serializeFilter(f), broken);
  for (const tier of ['t1', 't2']) {
    const r = applyIntents(f, [intent({ type: 'set-enabled', target: { type: 'a', tier }, enabled: false })]);
    assert.equal(r.unresolved[0].reason, 'unsafe-block', tier);
  }
  const fine = applyIntents(f, [intent({ type: 'set-visibility', target: { type: 'a', tier: 't3' }, visibility: 'Hide' })]);
  assert.equal(fine.unresolved.length, 0);
});

test('a tag used by two blocks is never edited (only one of them would change)', () => {
  const twice = 'Show # $type->a $tier->t1\n\tBaseType == "X"\n\nShow # $type->a $tier->t1\n\tBaseType == "Y"\n';
  const r = applyIntents(parseFilter(twice), [intent({ type: 'set-visibility', target: { type: 'a', tier: 't1' }, visibility: 'Hide' })]);
  assert.equal(r.unresolved[0].reason, 'unsafe-block');
});

test('base lists that exclude (!=) are not edited', () => {
  const text = 'Show # $type->a $tier->t1\n\tBaseType != "X"\n\tSetFontSize 30\n';
  const r = applyIntents(parseFilter(text), [intent({ type: 'add-base', target: { type: 'a', tier: 't1' }, base: 'Y' })]);
  assert.equal(r.unresolved[0].reason, 'no-base-list');
});

test('adding a base only where the block already lists bases', () => {
  const ok = applyIntents(sample(), [intent({ type: 'add-base', target: { type: 'currency', tier: 't3' }, base: 'Vaal Orb' })]);
  assert.equal(ok.unresolved.length, 0);
  assert.match(blockText(ok.filter, 'currency', 't3'), /"Regal Orb" "Vaal Orb"$/m);
  const bad = applyIntents(sample(), [intent({ type: 'add-base', target: { type: 'decorators->rare', tier: 'border' }, base: 'Vaal Orb' })]);
  assert.equal(bad.unresolved.length, 1);
  assert.equal(bad.unresolved[0].reason, 'no-base-list');
});

test('changing a threshold that exists, refusing one that does not', () => {
  const ok = applyIntents(sample(), [
    intent({ type: 'set-threshold', target: { type: 'gold', tier: 'stack2' }, condition: 'StackSize', operator: '>=', value: 1000 }),
  ]);
  assert.deepEqual(changedLines(serializeFilter(ok.filter), SAMPLE), ['\tStackSize >= 1000']);
  const bad = applyIntents(sample(), [
    intent({ type: 'set-threshold', target: { type: 'gold', tier: 'any' }, condition: 'StackSize', operator: '>=', value: 1000 }),
  ]);
  assert.equal(bad.unresolved[0].reason, 'no-condition');
});

test('style actions: replace, add before Continue, remove', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'set-action', target: { type: 'currency', tier: 't3' }, action: 'SetFontSize', values: ['44'] }),
    intent({ type: 'set-action', target: { type: 'currency', tier: 't3' }, action: 'PlayEffect', values: ['Blue'] }),
    intent({ type: 'set-action', target: { type: 'decorators->rare', tier: 'border' }, action: 'SetBackgroundColor', values: ['10', '10', '10', '255'] }),
    intent({ type: 'set-action', target: { type: 'currency', tier: 't2' }, action: 'PlayAlertSound', values: [] }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't3'), /\tSetFontSize 44\n\tSetTextColor 190 178 135\n\tPlayEffect Blue$/);
  assert.match(blockText(filter, 'decorators->rare', 'border'), /\tSetBackgroundColor 10 10 10 255\n\tContinue$/);
  assert.doesNotMatch(blockText(filter, 'currency', 't2'), /PlayAlertSound/);
});

test('sound: game sound replaces the old one in place, keeps the other lines', () => {
  const before = serializeFilter(sample());
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'set-sound', target: { type: 'currency', tier: 't1' }, sound: { kind: 'game', id: 3, volume: 200 } }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't1'), /\tSetBackgroundColor 255 255 255 255\n\tPlayAlertSound 3 200\n\tPlayEffect Red/);
  assert.deepEqual(changedLines(serializeFilter(filter), before), ['\tPlayAlertSound 3 200']);
});

test('sound: custom file is quoted, none removes every sound line, new sound goes before Continue', () => {
  const { filter, unresolved } = applyIntents(sample(), [
    intent({ type: 'set-sound', target: { type: 'currency', tier: 't2' }, sound: { kind: 'custom', file: 'meu som.mp3', volume: 300 } }),
    intent({ type: 'set-sound', target: { type: 'currency', tier: 't1' }, sound: null }),
    intent({ type: 'set-sound', target: { type: 'decorators->rare', tier: 'border' }, sound: { kind: 'game', id: 16, volume: 100 } }),
  ]);
  assert.equal(unresolved.length, 0);
  assert.match(blockText(filter, 'currency', 't2'), /\tCustomAlertSound "meu som.mp3" 300\n\tMinimapIcon/);
  assert.doesNotMatch(blockText(filter, 'currency', 't2'), /PlayAlertSound/);
  assert.doesNotMatch(blockText(filter, 'currency', 't1'), /AlertSound/);
  assert.match(blockText(filter, 'decorators->rare', 'border'), /\tPlayAlertSound 16 100\n\tContinue$/);
  const t2 = buildView(filter).categories.find((c) => c.id === 'currency').tiers.find((t) => t.tier === 't2');
  assert.deepEqual(t2.style.customSound, { file: 'meu som.mp3', volume: 300 });
});

test('sound: a missing tier is reported, bad sounds are refused', () => {
  const { unresolved } = applyIntents(sample(), [
    intent({ type: 'set-sound', target: { type: 'currency', tier: 'gone' }, sound: { kind: 'game', id: 1, volume: 300 } }),
  ]);
  assert.equal(unresolved[0].reason, 'tier-missing');
  const target = { type: 'currency', tier: 't1' };
  for (const sound of [
    { kind: 'game', id: 0, volume: 100 },
    { kind: 'game', id: 17, volume: 100 },
    { kind: 'game', id: 1, volume: 301 },
    { kind: 'game', id: 1.5, volume: 100 },
    { kind: 'custom', file: '../x.mp3', volume: 100 },
    { kind: 'custom', file: 'C:\\x.mp3', volume: 100 },
    { kind: 'custom', file: 'a"b.mp3', volume: 100 },
    { kind: 'custom', file: 'x.exe', volume: 100 },
    { kind: 'custom', file: '.mp3', volume: 100 },
    { kind: 'other', id: 1, volume: 100 },
    undefined,
  ]) assert.equal(validateIntent({ type: 'set-sound', target, sound }), null, JSON.stringify(sound));
});

test('switching a disabled block on and off', () => {
  const on = applyIntents(sample(), [intent({ type: 'set-enabled', target: { type: 'decorators->rare', tier: 'large' }, enabled: true })]);
  const block = on.filter.chunks[findTier(on.filter, 'decorators->rare', 'large')];
  assert.equal(block.enabled, true);
  assert.equal(block.lines[0].text, 'Show  # $type->decorators->rare $tier->large !gear_unstyled');
  assert.equal(block.lines[1].text, '\tWidth >= 2');
  const off = applyIntents(on.filter, [intent({ type: 'set-enabled', target: { type: 'decorators->rare', tier: 'large' }, enabled: false })]);
  assert.equal(serializeFilter(off.filter), SAMPLE);
});

test('replaying on a newer version lists what no longer fits and applies the rest', () => {
  const withoutT2 = SAMPLE.replace(/Show # %D6 \$type->currency \$tier->t2[\s\S]*?\n\n/, '');
  const intents = [
    intent({ type: 'move-base', target: { type: 'currency', tier: 't2' }, from: 't3', base: 'Regal Orb' }),
    intent({ type: 'set-visibility', target: { type: 'gold', tier: 'any' }, visibility: 'Hide' }),
  ];
  const { filter, unresolved } = applyIntents(parseFilter(withoutT2), intents);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].index, 0);
  assert.equal(unresolved[0].reason, 'tier-missing');
  assert.equal(filter.chunks[findTier(filter, 'gold', 'any')].visibility, 'Hide');
  assert.match(blockText(filter, 'currency', 't3'), /Regal Orb/);
});

test('invalid intents are refused', () => {
  const target = { type: 'currency', tier: 't1' };
  assert.equal(validateIntent(null), null);
  assert.equal(validateIntent({ type: 'delete-everything', target }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target: { type: ['currency'], tier: 't1' }, visibility: 'Hide' }), null);
  assert.equal(validateIntent({ type: 'move-base', target, from: ['t2'], base: 'X' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: 'Bad "quote"' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: 'Two\nlines' }), null);
  assert.equal(validateIntent({ type: 'add-base', target, base: '' }), null);
  // Inherited object keys are not actions (they would let any value into the filter file).
  assert.equal(validateIntent({ type: 'set-action', target, action: 'constructor', values: ['x\nShow'] }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: '__proto__', values: ['1'] }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target, visibility: 'Maybe' }), null);
  assert.equal(validateIntent({ type: 'set-threshold', target, condition: 'StackSize', operator: '>=', value: 'lots' }), null);
  assert.equal(validateIntent({ type: 'set-threshold', target, condition: 'Rarity', operator: '>=', value: 1 }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: 'RunProgram', values: ['x'] }), null);
  assert.equal(validateIntent({ type: 'set-action', target, action: 'SetTextColor', values: ['1;2'] }), null);
  assert.equal(validateIntent({ type: 'set-visibility', target: { type: 'a b', tier: 't1' }, visibility: 'Hide' }), null);
  const clean = validateIntent({ type: 'set-visibility', target, visibility: 'Hide', evil: 1 });
  assert.equal(clean.evil, undefined);
});

test('view groups tiers by category with their look', () => {
  const view = buildView(sample());
  assert.deepEqual(view.categories.map((c) => c.id), ['gold', 'decorators', 'currency', 'uniques']);
  const currency = view.categories.find((c) => c.id === 'currency');
  assert.deepEqual(currency.tiers.map((t) => t.tier), ['t1', 't2', 't3', 'trash']);
  const t1 = currency.tiers[0];
  assert.deepEqual(t1.bases, ['Divine Orb', 'Mirror of Kalandra']);
  assert.equal(t1.style.fontSize, 45);
  assert.deepEqual(t1.style.text, [255, 0, 0, 255]);
  assert.deepEqual(t1.style.minimap, { size: 0, color: 'Red', shape: 'Star' });
  assert.equal(currency.tiers[3].visibility, 'Hide');
  const decorators = view.categories.find((c) => c.id === 'decorators');
  assert.deepEqual(decorators.tiers.map((t) => [t.type, t.enabled]), [['decorators->rare', true], ['decorators->rare', false]]);
});

test('online filter header', () => {
  assert.deepEqual(readHeader(SAMPLE), { name: 'Sample Filter', realm: 'poe2', version: '0.1', strictness: '', style: '' });
  assert.deepEqual(readHeader('Show\n\tSetFontSize 30\n'), { name: '', realm: '', version: '', strictness: '', style: '' });
});

test('the strictness and style chosen on FilterBlade are read from the header', () => {
  const text = ['#Online Item Filter', '#name:Mine', '#realm:poe2', '#===', '# TYPE:     2-SEMI-STRICT\r', '# STYLE:    COBALT', '# TYPE: 9-FAKE', 'Show'].join('\n');
  const h = readHeader(text);
  assert.equal(h.strictness, '2-SEMI-STRICT');
  assert.equal(h.style, 'COBALT');
  assert.equal(readHeader('# TYPE: <script>\n').strictness, '');
  // Another author's own `# TYPE:` is not a NeverSink strictness.
  assert.deepEqual([readHeader('# TYPE: SSF\n# STYLE: DARK\n').strictness, readHeader('# TYPE: SSF\n# STYLE: DARK\n').style], ['', '']);
});

test('only PoE2 online filters are listed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const online = path.join(dir, 'OnlineFilters');
    fs.mkdirSync(online);
    fs.writeFileSync(path.join(online, 'abc123'), SAMPLE);
    fs.writeFileSync(path.join(online, 'poe1file'), SAMPLE.replace('#realm:poe2', '#realm:pc').replace('Sample Filter', 'Old'));
    fs.mkdirSync(path.join(online, 'folder'));
    const list = listOnlineFilters(dir);
    assert.deepEqual(list.map((f) => [f.file, f.name, f.version]), [['abc123', 'Sample Filter', '0.1']]);
    assert.equal(typeof list[0].hash, 'string');
    assert.ok(list[0].mtimeMs > 0);
    assert.deepEqual(listOnlineFilters(path.join(dir, 'missing')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a tier with an indented header can be switched off and on again', () => {
  const text = '  Show # $type->currency $tier->t1\n\tBaseType == "Divine Orb"\n\tSetFontSize 45\n\n';
  const target = { type: 'currency', tier: 't1' };
  const off = applyIntents(parseFilter(text), [{ type: 'set-enabled', target, enabled: false }]);
  assert.deepEqual(off.unresolved, []);
  assert.equal(serializeFilter(off.filter), '  #Show # $type->currency $tier->t1\n#\tBaseType == "Divine Orb"\n#\tSetFontSize 45\n\n');
  const reread = parseFilter(serializeFilter(off.filter));
  assert.equal(reread.chunks[findTier(reread, 'currency', 't1')].enabled, false);
  const on = applyIntents(off.filter, [{ type: 'set-enabled', target, enabled: true }]);
  assert.equal(serializeFilter(on.filter), text);
  const emptied = applyIntents(parseFilter(text), [{ type: 'remove-base', target, base: 'Divine Orb' }]);
  assert.deepEqual(emptied.unresolved, []);
  assert.match(serializeFilter(emptied.filter), /^ {2}#Show/);
});

test('the changes follow the filter when its name or file changes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const store = require('../main/src/lootfilter/filter-store.cjs');
    store.initStore(dir, () => {});
    const intent = { type: 'set-visibility', target: { type: 'currency', tier: 't1' }, visibility: 'Hide' };
    store.setActive({ file: 'abc123', name: 'Old' });
    store.setIntents('Old', [intent]);
    store.markApplied('Old', 'h1', 'c1');
    store.followActive('abc123', 'New');
    assert.deepEqual(store.getData().active, { file: 'abc123', name: 'New' });
    assert.deepEqual(store.intentsFor('New'), [intent]);
    assert.deepEqual(store.intentsFor('Old'), []);
    assert.equal(store.getData().applied.New.hash, 'h1');
    store.followActive('xyz789', 'New');
    assert.deepEqual(store.getData().active, { file: 'xyz789', name: 'New' });
    assert.deepEqual(store.intentsFor('New'), [intent]);
    store.initStore(dir, () => {});
    assert.deepEqual(store.intentsFor('New'), [intent]);
    store.setActive({ file: 'f2', name: 'Plain' });
    store.followActive('f2', 'New');
    assert.deepEqual(store.intentsFor('New'), []);
    assert.equal(store.getData().applied.New, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two backups in the same second do not overwrite each other', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const store = require('../main/src/lootfilter/filter-store.cjs');
    store.initStore(dir, () => {});
    const local = path.join(dir, 'GuiaDoExilado.filter');
    fs.writeFileSync(local, 'one');
    store.backupLocal(local);
    // Two Applies are never closer than a couple of milliseconds.
    for (const until = Date.now() + 2; Date.now() < until; );
    fs.writeFileSync(local, 'two');
    store.backupLocal(local);
    const kept = fs.readdirSync(path.join(dir, 'lootfilter-backups')).map((f) => fs.readFileSync(path.join(dir, 'lootfilter-backups', f), 'utf8'));
    assert.deepEqual(kept.sort(), ['one', 'two']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('repeated Applies with the same text keep the older backups', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-lootfilter-'));
  try {
    const store = require('../main/src/lootfilter/filter-store.cjs');
    store.initStore(dir, () => {});
    const local = path.join(dir, 'GuiaDoExilado.filter');
    fs.writeFileSync(local, 'player own filter');
    store.backupLocal(local);
    fs.writeFileSync(local, 'app output');
    for (let i = 0; i < 8; i++) {
      for (const until = Date.now() + 2; Date.now() < until; );
      store.backupLocal(local);
    }
    const backups = path.join(dir, 'lootfilter-backups');
    const kept = fs.readdirSync(backups).map((f) => fs.readFileSync(path.join(backups, f), 'utf8'));
    assert.deepEqual(kept.sort(), ['app output', 'player own filter']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const { mergeIntents, withoutLook } = require('../main/src/lootfilter/filter-changes.cjs');
const look = await import('../renderer/src/web/lootfilter/lootfilter-look.ts');

const T1 = { type: 'currency', tier: 't1' };
const T3 = { type: 'currency', tier: 't3' };
const action = (target, name, values) => intent({ type: 'set-action', target, action: name, values });
const tierOf = (filter, target) =>
  buildView(filter)
    .categories.find((c) => c.id === target.type)
    .tiers.find((t) => t.tier === target.tier);

test('no icon and no beam are written as switched off, and the view shows none', () => {
  const { filter, unresolved } = applyIntents(sample(), [action(T1, 'MinimapIcon', ['-1']), action(T1, 'PlayEffect', ['None'])]);
  assert.deepEqual(unresolved, []);
  assert.match(blockText(filter, 'currency', 't1'), /\tPlayEffect None\n\tMinimapIcon -1$/);
  assert.equal(tierOf(filter, T1).style.minimap, undefined);
  assert.equal(tierOf(filter, T1).style.effect, undefined);
  for (const values of [['-2'], ['0'], ['-1', 'Red', 'Star']])
    assert.equal(validateIntent({ type: 'set-action', target: T1, action: 'MinimapIcon', values }), null, values.join(' '));
});

test('several changes at once replace the older ones of the same setting', () => {
  const first = mergeIntents(sample(), [], [action(T3, 'SetFontSize', ['20'])]);
  const next = mergeIntents(sample(), first, [action(T3, 'SetFontSize', ['44']), action(T3, 'PlayEffect', ['Blue'])]);
  assert.deepEqual(
    next.map((i) => [i.action, i.values.join(' ')]),
    [['SetFontSize', '44'], ['PlayEffect', 'Blue']],
  );
});

test('going back to what the online filter has drops the change', () => {
  const changed = mergeIntents(sample(), [], [action(T3, 'SetFontSize', ['20']), action(T3, 'PlayEffect', ['Blue'])]);
  const back = mergeIntents(sample(), changed, [action(T3, 'SetFontSize', ['38']), action(T3, 'PlayEffect', [])]);
  assert.deepEqual(back, []);
});

test('back to the original look keeps the items the player moved and the other tiers', () => {
  const list = [
    intent({ type: 'add-base', target: T3, base: 'Vaal Orb' }),
    action(T3, 'SetFontSize', ['20']),
    intent({ type: 'set-sound', target: T3, sound: { kind: 'game', id: 1, volume: 300 } }),
    intent({ type: 'set-visibility', target: T3, visibility: 'Hide' }),
    action(T1, 'SetFontSize', ['30']),
  ];
  assert.deepEqual(
    withoutLook(list, T3).map((i) => `${i.type}|${i.target.tier}`),
    ['add-base|t3', 'set-visibility|t3', 'set-action|t1'],
  );
});

test('colors turn into hex and opacity and back', () => {
  assert.equal(look.toHex([255, 128, 0, 100]), '#ff8000');
  assert.equal(look.toPercent([255, 128, 0, 100]), 39);
  assert.equal(look.toPercent([1, 2, 3]), 100);
  assert.equal(look.alphaOf(100), 255);
  assert.equal(look.alphaOf(0), 0);
  // A new color keeps the exact opacity the filter had, so choosing the old color again undoes the change.
  assert.deepEqual(look.colorValues('#ff8000', 180), ['255', '128', '0', '180']);
});

test('pasting a look sends only what differs and gives the same result', () => {
  const source = tierOf(sample(), T1).style;
  const target = tierOf(sample(), T3);
  const intents = look.pasteIntents(source, target);
  assert.ok(intents.every((i) => validateIntent(i)), JSON.stringify(intents));
  const { filter, unresolved } = applyIntents(sample(), intents);
  assert.deepEqual(unresolved, []);
  assert.deepEqual(tierOf(filter, T3).style, source);
  assert.deepEqual(look.pasteIntents(source, tierOf(filter, T3)), []);
});

test('pasting a plain look switches the icon, beam, colors and sound off', () => {
  const source = tierOf(sample(), T3).style;
  const { filter } = applyIntents(sample(), look.pasteIntents(source, tierOf(sample(), T1)));
  assert.deepEqual(tierOf(filter, T1).style, source);
  assert.match(blockText(filter, 'currency', 't1'), /MinimapIcon -1/);
  assert.match(blockText(filter, 'currency', 't1'), /PlayEffect None/);
});

test('an optional custom sound stays optional when its volume changes or it is pasted', () => {
  const text = ['Show # $type->currency $tier->t1', '\tCustomAlertSoundOptional "meu.mp3" 100', '', 'Show # $type->currency $tier->t3', '\tSetFontSize 30', ''].join('\n');
  const base = parseFilter(text);
  const source = tierOf(base, T1).style;
  assert.deepEqual(source.customSound, { file: 'meu.mp3', volume: 100, optional: true });
  const louder = applyIntents(base, [intent({ type: 'set-sound', target: T1, sound: { ...look.soundOf(source), volume: 300 } })]);
  assert.match(blockText(louder.filter, 'currency', 't1'), /	CustomAlertSoundOptional "meu.mp3" 300/);
  const pasted = applyIntents(base, look.pasteIntents(source, tierOf(base, T3)).map(intent));
  assert.match(blockText(pasted.filter, 'currency', 't3'), /	CustomAlertSoundOptional "meu.mp3" 100/);
});

test('a sound the app cannot write does not stop the rest of the look from being pasted', () => {
  for (const sound of [{ sound: { id: NaN, volume: 300 } }, { sound: { id: 21, volume: 300 } }, { customSound: { file: 'sub/x.mp3', volume: 300 } }]) {
    const intents = look.pasteIntents({ fontSize: 40, ...sound }, tierOf(sample(), T1));
    assert.ok(intents.every((i) => validateIntent(i)), JSON.stringify(sound));
    assert.ok(!intents.some((i) => i.type === 'set-sound'), JSON.stringify(sound));
    assert.ok(intents.some((i) => i.action === 'SetFontSize'));
  }
});

// Rules that come earlier in the file take the item before the tier does (campaign, stacks).
const EARLIER = [
  'Show # $type->currency->leveling $tier->rare',
  '\tClass == "Stackable Currency"',
  '\tBaseType == "Regal Orb" "Chaos Orb"',
  '\tAreaLevel <= 64',
  '\tPlayAlertSound 2 300',
  '',
  'Hide # $type->currency->stacks $tier->big',
  '\tStackSize >= 5',
  '\tBaseType "Regal"',
  '',
  'Show # $type->currency->quality $tier->only',
  '\tRarity Magic',
  '\tBaseType == "Regal Orb"',
  '\tAreaLevel <= 64',
  '',
  'Show # $type->decorators->x $tier->keeps',
  '\tBaseType == "Regal Orb"',
  '\tAreaLevel <= 64',
  '\tContinue',
  '',
  '#Show # $type->currency->leveling $tier->off',
  '#\tBaseType == "Regal Orb"',
  '#\tAreaLevel <= 64',
  '',
  'Show # $type->currency $tier->c',
  '\tClass == "Stackable Currency"',
  '\tBaseType == "Regal Orb" "Vaal Orb"',
  '',
  'Show # $type->currency $tier->late',
  '\tBaseType == "Regal Orb"',
  '\tAreaLevel >= 65',
  '',
  'Show # $type->other $tier->t1',
  '\tClass == "Gems"',
  '\tBaseType == "Regal Orb"',
  '',
].join('\n');

const overridesOf = (type, tier) =>
  buildView(parseFilter(EARLIER))
    .categories.flatMap((c) => c.tiers)
    .find((t) => t.type === type && t.tier === tier).overrides ?? [];

test('a tier lists the earlier rules that take its items', () => {
  assert.deepEqual(overridesOf('currency', 'c'), [
    { type: 'currency->leveling', tier: 'rare', visibility: 'Show', bases: ['Regal Orb'], when: [{ key: 'AreaLevel', op: '<=', value: 64 }] },
    { type: 'currency->stacks', tier: 'big', visibility: 'Hide', bases: ['Regal Orb'], when: [{ key: 'StackSize', op: '>=', value: 5 }] },
  ]);
});

test('rules that cannot meet the tier are not listed', () => {
  // The campaign rule never meets an endgame tier; another item class never meets a currency rule.
  assert.deepEqual(overridesOf('currency', 'late').map((o) => o.tier), ['big']);
  assert.deepEqual(overridesOf('other', 't1').map((o) => o.tier), ['big', 'late']);
  assert.deepEqual(overridesOf('currency->leveling', 'rare'), []);
});

test('tiers of the same kind are a ladder the player already sees side by side', () => {
  const ladder = `Show # $type->gold $tier->big
	StackSize >= 500
	BaseType == "Gold"

Show # $type->gold $tier->any
	BaseType == "Gold"
`;
  assert.equal(tierOf(parseFilter(ladder), { type: 'gold', tier: 'any' }).overrides, undefined);
});

test('a rule the game never reaches is not reported', () => {
  const text = `Show # $type->currency->leveling $tier->first
	BaseType == "Scroll of Wisdom"
	AreaLevel <= 17

Show # $type->currency->leveling $tier->never
	BaseType == "Scroll of Wisdom"
	AreaLevel < 14

Show # $type->currency->always $tier->all
	BaseType == "Chaos Orb"

Show # $type->currency->leveling $tier->shadowed
	BaseType == "Chaos Orb"
	AreaLevel <= 64

Show # $type->currency $tier->low
	BaseType == "Scroll of Wisdom" "Chaos Orb"
`;
  const low = buildView(parseFilter(text))
    .categories.flatMap((c) => c.tiers)
    .find((t) => t.tier === 'low');
  assert.deepEqual(low.overrides.map((o) => o.tier), ['first']);
});

test('items a tier excludes (`!=`) are not reported as taken earlier', () => {
  const text = `Show # $type->currency->leveling $tier->rare
	BaseType == "Regal Orb"
	AreaLevel <= 64

Show # $type->currency $tier->rest
	BaseType != "Regal Orb"
	Class == "Stackable Currency"
`;
  assert.equal(tierOf(parseFilter(text), { type: 'currency', tier: 'rest' }).overrides, undefined);
});

test('the file text given to the merge counts the same as serializing the base', () => {
  const base = sample();
  const incoming = [action(T3, 'SetFontSize', ['20']), action(T3, 'SetFontSize', ['38'])];
  assert.deepEqual(mergeIntents(base, [], incoming, SAMPLE), mergeIntents(base, [], incoming));
});

// The same item in several lists, with different rules (rares by level), plus one tier of its own.
const MANY = [
  ['a', 'AreaLevel >= 65', '"Orb A" "Orb B"'],
  ['b', 'AreaLevel >= 70', '"Orb C"'],
  ['c', 'AreaLevel >= 75', '"Orb D" "Orb A"'],
  ['d', 'AreaLevel >= 80', '"Orb E"'],
]
  .map(([tier, rule, bases]) => `Show # $type->cur $tier->${tier}\n\t${rule}\n\tBaseType == ${bases}\n`)
  .join('\n');
const move = (type, base, from, to) => intent({ type: 'move-base', target: { type, tier: to }, from, base });
const holders = (filter, type, base) =>
  filter.chunks
    .filter((c) => c.tag?.type === type && c.enabled && c.conditions.some((x) => x.key === 'BaseType' && x.values.includes(base)))
    .map((c) => c.tag.tier)
    .sort()
    .join();
// One change at a time, as the screen sends them.
const play = (base, intents) => {
  const list = intents.reduce((l, i) => mergeIntents(base, l, [i]), []);
  return { list, ...applyIntents(base, list) };
};

test('an item in several tiers can be moved again and again', () => {
  const base = parseFilter(MANY);
  const steps = [move('cur', 'Orb A', 'a', 'b'), move('cur', 'Orb A', 'b', 'd')];
  assert.equal(holders(play(base, steps.slice(0, 1)).filter, 'cur', 'Orb A'), 'b,c');
  const two = play(base, steps);
  assert.deepEqual(two.unresolved, []);
  assert.equal(holders(two.filter, 'cur', 'Orb A'), 'c,d');
  // One line in "Your changes", from the tier the filter had it in: undoing it goes back to the original.
  assert.deepEqual(two.list, [move('cur', 'Orb A', 'a', 'd')]);
  assert.deepEqual(play(base, [...steps, move('cur', 'Orb A', 'd', 'a')]).list, []);
});

test('moving another copy of the item keeps the first move', () => {
  const base = parseFilter(MANY);
  const r = play(base, [move('cur', 'Orb A', 'a', 'b'), move('cur', 'Orb A', 'c', 'd')]);
  assert.equal(holders(r.filter, 'cur', 'Orb A'), 'b,d');
  // Both copies in one tier: they leave it together.
  const joined = play(base, [move('cur', 'Orb A', 'a', 'c'), move('cur', 'Orb A', 'c', 'd')]);
  assert.equal(holders(joined.filter, 'cur', 'Orb A'), 'd');
  assert.deepEqual(joined.unresolved, []);
});

test('an item taken out comes back when added again, with no change left', () => {
  const base = parseFilter(MANY);
  const out = (tier) => intent({ type: 'remove-base', target: { type: 'cur', tier }, base: 'Orb A' });
  const add = (tier) => intent({ type: 'add-base', target: { type: 'cur', tier }, base: 'Orb A' });
  assert.equal(holders(play(base, [out('a')]).filter, 'cur', 'Orb A'), 'c');
  assert.deepEqual(play(base, [out('a'), add('a')]).list, []);
  assert.deepEqual(play(base, [out('a'), add('a'), out('a')]).list, [out('a')]);
  assert.deepEqual(play(base, [move('cur', 'Orb A', 'a', 'b'), out('b')]).list, [out('a')]);
  assert.deepEqual(play(base, [move('cur', 'Orb A', 'a', 'b'), out('b'), add('a')]).list, []);
  assert.deepEqual(play(base, [add('b'), out('b')]).list, []);
});

test('a move saved by an older version that no longer applies gives way to a new one', () => {
  const base = parseFilter(MANY);
  const broken = [move('cur', 'Orb A', 'b', 'd')];
  assert.equal(applyIntents(base, broken).unresolved[0].reason, 'ambiguous');
  assert.deepEqual(mergeIntents(base, broken, [move('cur', 'Orb A', 'a', 'b')]), [move('cur', 'Orb A', 'a', 'b')]);
});

test('a name the filter writes with a space at the end can be taken out and put back', () => {
  const base = parseFilter('Show # $type->omen $tier->rest\n\tBaseType "Omen " "Relic "\n');
  const target = { type: 'omen', tier: 'rest' };
  const out = intent({ type: 'remove-base', target, base: 'Omen ' });
  const r = play(base, [out]);
  assert.deepEqual(r.unresolved, []);
  assert.match(serializeFilter(r.filter), /\tBaseType "Relic "$/m);
  assert.deepEqual(play(base, [out, intent({ type: 'add-base', target, base: 'Omen ' })]).list, []);
  assert.equal(validateIntent({ type: 'add-base', target, base: '  ' }), null);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Filtro de itens: ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
