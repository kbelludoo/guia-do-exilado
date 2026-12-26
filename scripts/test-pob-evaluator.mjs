// Upgrader scoring and PoB code import, with a fake PoB bridge (no PoB needed). Usage: node --no-warnings scripts/test-pob-evaluator.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeMetrics, evaluateItem, ItemEvaluationCache } = require('../main/src/pob/pob-evaluator.cjs');
const { PobError } = require('../main/src/pob/lua-host.cjs');

let errors = 0;
const tests = [];
// Run one after another: some tests swap globalThis.fetch.
const test = (name, fn) => tests.push({ name, fn });

const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'scripts', 'fixtures');
const ITEM = (name) => fs.readFileSync(path.join(fixtures, 'items', name), 'utf8');
const PT_ITEMS = fs.readFileSync(path.join(fixtures, 'itens-pt.txt'), 'utf8').split(/^=====$/m).map((s) => s.trim());
const RING = ITEM('breach-ring.txt');
const BOW = ITEM('obliterator-bow.txt');
const PT_BOOTS = PT_ITEMS[0];

const BUILD_INFO = { main_skill_identity: { skill_id: 'IceShotPlayer', skill_name: 'Ice Shot', damage_owner: 'PLAYER' }, full_dps_skills: [] };
const base = (over = {}) => ({
  CombinedDPS: 1000,
  TotalDPS: 1000,
  TotalEHP: 10000,
  PhysicalMaximumHitTaken: 5000,
  FireMaximumHitTaken: 8000,
  ColdMaximumHitTaken: 8000,
  LightningMaximumHitTaken: 8000,
  ChaosMaximumHitTaken: 6000,
  Life: 2000,
  EnergyShield: 0,
  MovementSpeedMod: 1.1,
  FireResist: 75,
  ColdResist: 75,
  LightningResist: 75,
  ChaosResist: 0,
  FireResistMax: 75,
  ColdResistMax: 75,
  LightningResistMax: 75,
  ChaosResistMax: 75,
  ...over,
});
const META = { identityKey: 'build.xml|1|set|tree|load', buildInfo: BUILD_INFO, buildPath: 'C:/b/build.xml', itemSet: 'Main', treeSet: 'Tree', context: 'MAP' };

// slots: [{ slot, candidate?: metricsOverride, error?, slot_item? }]
function fakeHost({ item = { name: 'Golem Finger', base_name: 'Breach Ring', rarity: 'RARE', type: 'Ring' }, compatible = null, resolved = [], slots = [], parseError = null, baseline = base() } = {}) {
  const calls = [];
  return {
    calls,
    dispatchBridge(cmd, args) {
      calls.push(cmd);
      if (cmd === 'parse_item') {
        if (parseError) throw parseError;
        return { item, compatible_slots: compatible ?? slots.map((s) => s.slot), category: item.type };
      }
      if (cmd === 'resolve_compatible_slots') return { compatible_slots: resolved };
      if (cmd === 'evaluate_item_slots') {
        assert.deepEqual(args.slots, compatible ?? slots.map((s) => s.slot));
        return {
          baseline: { metrics: baseline },
          slots: slots.map((s) => ({
            slot: s.slot,
            error: s.error,
            slot_item: s.slot_item,
            candidate: s.candidate === undefined ? undefined : s.candidate === null ? null : { metrics: base(s.candidate) },
          })),
        };
      }
      throw new Error('unexpected bridge call ' + cmd);
    },
  };
}
const evaluate = (host, params = {}, cache = null, meta = META) => evaluateItem(host, meta, { item_raw: RING, ...params }, cache);
const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof PobError && e.code === code, `expected PobError ${code}`);

// --- normalizeMetrics ---

test('normalizeMetrics: CombinedDPS is the main damage, TotalDPS only when it is missing', () => {
  assert.equal(normalizeMetrics({ CombinedDPS: 10, TotalDPS: 20 }).offense.primary_dps, 10);
  assert.equal(normalizeMetrics({ TotalDPS: 20 }).offense.primary_dps, 20);
});

test('normalizeMetrics: FullDPS and AverageDamage are never used as the main damage', () => {
  const m = normalizeMetrics({ FullDPS: 999, AverageDamage: 50 });
  assert.equal(m.offense.primary_dps, null);
  assert.equal(m.offense.full_dps, 999);
});

test('normalizeMetrics: with the build, the main damage is the same number the comparison uses', () => {
  const minion = { main_skill_identity: { skill_id: 'x', damage_owner: 'MINION' }, full_dps_skills: [] };
  assert.equal(normalizeMetrics({ CombinedDPS: 0, 'Minion.CombinedDPS': 500 }, minion).offense.primary_dps, 500);
  assert.equal(normalizeMetrics({ CombinedDPS: 10, FullDPS: 90 }, { ...BUILD_INFO, full_dps_skills: ['Ice Shot'] }).offense.primary_dps, 90);
  assert.equal(normalizeMetrics({ CombinedDPS: 10, TotalDPS: 10 }, BUILD_INFO).offense.primary_dps, 10);
  assert.equal(normalizeMetrics({ TotalDPS: 20 }, {}).offense.primary_dps, 20);
});

test('normalizeMetrics: strings with numbers are read, booleans, NaN, Infinity and objects are not', () => {
  const m = normalizeMetrics({ Life: '1234', EnergyShield: true, Mana: NaN, Armour: Infinity, Evasion: { x: 1 }, TotalEHP: null, Speed: '' });
  assert.equal(m.defense.life, 1234);
  assert.equal(m.defense.energy_shield, null);
  assert.equal(m.resources.mana, null);
  assert.equal(m.defense.armour, null);
  assert.equal(m.defense.evasion, null);
  assert.equal(m.defense.ehp, null);
  // Number('') is 0: an empty string from PoB reads as zero speed.
  assert.equal(m.offense.speed, 0);
});

test('normalizeMetrics: null, a string and an array give the same empty shape', () => {
  const empty = normalizeMetrics({});
  for (const raw of [null, undefined, 'CombinedDPS', 42, []]) assert.deepEqual(normalizeMetrics(raw), empty);
  assert.equal(empty.offense.primary_dps, null);
  assert.deepEqual(Object.keys(empty), ['offense', 'defense', 'resources']);
});

test('normalizeMetrics: resists, overcap and caps go to their own groups', () => {
  const m = normalizeMetrics({ FireResist: 75, FireResistOverCap: 20, FireResistMax: 78, ChaosResist: -60 });
  assert.deepEqual(m.defense.resists, { fire: 75, cold: null, lightning: null, chaos: -60 });
  assert.equal(m.defense.resist_overcap.fire, 20);
  assert.equal(m.defense.resist_cap.fire, 78);
});

test('normalizeMetrics: inherited keys (__proto__ payload) are not read as metrics', () => {
  const raw = JSON.parse('{"__proto__": {"Life": 5000}, "Mana": 10}');
  const m = normalizeMetrics(raw);
  assert.equal(m.resources.mana, 10);
  assert.equal({}.Life, undefined, 'Object.prototype polluted');
  assert.equal(m.defense.life, null);
});

// --- evaluateItem: input checks ---

test('evaluateItem: empty or blank item text is refused before PoB is called', () => {
  for (const raw of ['', '   \n\t ', undefined, null]) {
    const host = fakeHost();
    throwsCode(() => evaluateItem(host, META, { item_raw: raw }), 'ITEM_PARSE_FAILED');
    assert.deepEqual(host.calls, []);
  }
  throwsCode(() => evaluateItem(fakeHost(), META), 'ITEM_PARSE_FAILED');
});

test('evaluateItem: a PoB parse error on a Portuguese item becomes UNSUPPORTED_GAME_LANGUAGE', () => {
  const host = fakeHost({ parseError: new Error('lua: bad item') });
  assert.throws(
    () => evaluate(host, { item_raw: PT_BOOTS }),
    (e) => e instanceof PobError && e.code === 'UNSUPPORTED_GAME_LANGUAGE' && e.details.language === 'pt-BR' && e.details.originalError === 'lua: bad item',
  );
});

test('evaluateItem: a PoB parse error on an English item is passed on unchanged', () => {
  const original = new Error('lua: bad item');
  assert.throws(() => evaluate(fakeHost({ parseError: original }), { item_raw: BOW }), (e) => e === original);
});

test('evaluateItem: every Portuguese fixture item is detected as Portuguese, no English fixture is', () => {
  const original = new Error('x');
  for (const raw of PT_ITEMS.filter((t) => /^Classe do Item:/.test(t) && /Requer|Nível do Item/.test(t))) {
    assert.throws(() => evaluate(fakeHost({ parseError: original }), { item_raw: raw }), (e) => e.code === 'UNSUPPORTED_GAME_LANGUAGE', raw.split('\n')[2]);
  }
  for (const f of fs.readdirSync(path.join(fixtures, 'items'))) {
    assert.throws(() => evaluate(fakeHost({ parseError: original }), { item_raw: ITEM(f) }), (e) => e === original, f);
  }
});

test('evaluateItem: no compatible slot gives ITEM_UNSUPPORTED (English) or the language error (Portuguese)', () => {
  const host = fakeHost({ compatible: [], resolved: [] });
  throwsCode(() => evaluate(host, { item_raw: BOW }), 'ITEM_UNSUPPORTED');
  assert.deepEqual(host.calls, ['parse_item', 'resolve_compatible_slots']);
  throwsCode(() => evaluate(fakeHost({ compatible: [] }), { item_raw: PT_BOOTS }), 'UNSUPPORTED_GAME_LANGUAGE');
});

test('evaluateItem: a weapon PoB cannot swap back (bow in a dagger build) gets its own code; other items keep RESTORE_FAILED', () => {
  const restoreFails = (item) => {
    const host = fakeHost({ item, slots: [{ slot: 'Weapon 1', candidate: {} }] });
    host.dispatchBridge = ((orig) => (cmd, args) => {
      if (cmd === 'evaluate_item_slots') throw new PobError('RESTORE_FAILED', 'restored state does not match baseline');
      return orig(cmd, args);
    })(host.dispatchBridge);
    return host;
  };
  throwsCode(() => evaluate(restoreFails({ name: 'x', base_name: 'Gemini Bow', rarity: 'RARE', type: 'Bow', weapon: true, two_hand: true }), { item_raw: BOW }), 'WEAPON_SWAP_UNSUPPORTED');
  throwsCode(() => evaluate(restoreFails({ name: 'x', base_name: 'Breach Ring', rarity: 'RARE', type: 'Ring' })), 'RESTORE_FAILED');
});

test('evaluateItem: slots missing from parse_item are asked to resolve_compatible_slots', () => {
  const host = fakeHost({ compatible: [], resolved: ['Ring 1'], slots: [{ slot: 'Ring 1', candidate: {} }] });
  host.dispatchBridge = ((orig) => (cmd, args) => (cmd === 'evaluate_item_slots' ? { baseline: { metrics: base() }, slots: [{ slot: 'Ring 1', candidate: { metrics: base() } }] } : orig(cmd, args)))(host.dispatchBridge);
  const out = evaluate(host);
  assert.equal(out.recommended_slot, 'Ring 1');
});

test('evaluateItem: a broken item text (only the header lines) still reaches PoB, PoB decides', () => {
  const broken = RING.split('--------')[0];
  const host = fakeHost({ compatible: [], resolved: [] });
  throwsCode(() => evaluate(host, { item_raw: broken }), 'ITEM_UNSUPPORTED');
});

test('evaluateItem: text that is not an item asks to copy again; an item PoB does not know is not covered', () => {
  const unknown = () => {
    const host = fakeHost({});
    host.dispatchBridge = () => { throw new PobError('ITEM_UNSUPPORTED', 'item base type could not be resolved'); };
    return host;
  };
  throwsCode(() => evaluate(unknown(), { item_raw: 'anything' }), 'ITEM_PARSE_FAILED');
  throwsCode(() => evaluate(unknown(), { item_raw: 'Item Class: Tablet\nRarity: Rare\nX\nY Tablet' }), 'ITEM_UNSUPPORTED');
});

// --- evaluateItem: slots, jewels, ranking ---

test('two ring slots: the better one is recommended, and only one is', () => {
  const host = fakeHost({
    slots: [
      { slot: 'Ring 1', candidate: { CombinedDPS: 1020, TotalDPS: 1020 }, slot_item: { title: 'Old Ring', base_name: 'Iron Ring' } },
      { slot: 'Ring 2', candidate: { CombinedDPS: 1200, TotalDPS: 1200 } },
    ],
  });
  const out = evaluate(host);
  assert.equal(out.recommended_slot, 'Ring 2');
  assert.deepEqual(out.slots.map((s) => [s.pob_slot, s.product_slot, s.is_recommended]), [['Ring 1', 'RING_1', false], ['Ring 2', 'RING_2', true]]);
  assert.equal(out.presentation, out.slots[1].presentation);
  assert.ok(out.slots.every((s) => !('_rankKey' in s)), 'internal rank key leaked');
  assert.equal(out.slots[0].presentation.baseline_line, 'Old Ring');
  assert.deepEqual(out.slots[0].presentation.compared_against, { name: 'Old Ring', base_type: 'Iron Ring', slot: 'Ring 1' });
  assert.equal(out.slots[1].presentation.baseline_line, 'Empty slot');
});

test('same verdict: the higher score wins; same score: the bigger damage gain wins', () => {
  const a = evaluate(fakeHost({ slots: [{ slot: 'Ring 1', candidate: { CombinedDPS: 1300, TotalDPS: 1300 } }, { slot: 'Ring 2', candidate: { CombinedDPS: 1500, TotalDPS: 1500 } }] }));
  assert.equal(a.slots[0].presentation.verdict, a.slots[1].presentation.verdict);
  assert.equal(a.recommended_slot, 'Ring 2');
  const b = evaluate(fakeHost({ slots: [{ slot: 'Ring 1', candidate: { CombinedDPS: 1003, TotalDPS: 1003 } }, { slot: 'Ring 2', candidate: { CombinedDPS: 1006, TotalDPS: 1006 } }] }));
  assert.equal(b.slots[0].presentation.score, b.slots[1].presentation.score);
  assert.equal(b.recommended_slot, 'Ring 2');
});

test('a slot that worsens a resistance below the cap loses to a clean one, even with a higher score', () => {
  const out = evaluate(
    fakeHost({
      baseline: base({ FireResist: 72 }),
      slots: [
        { slot: 'Ring 1', candidate: { CombinedDPS: 1600, TotalDPS: 1600, FireResist: 71 } },
        { slot: 'Ring 2', candidate: { CombinedDPS: 1060, TotalDPS: 1060, FireResist: 72 } },
      ],
    }),
  );
  assert.ok(out.slots[0].presentation.score > out.slots[1].presentation.score);
  assert.equal(out.recommended_slot, 'Ring 2');
});

test('a slot that leaves too little Spirit loses to a clean one, even with a higher score', () => {
  const out = evaluate(
    fakeHost({
      baseline: base({ SpiritUnreserved: 10 }),
      slots: [
        { slot: 'Ring 1', candidate: { SpiritUnreserved: -20, CombinedDPS: 1600, TotalDPS: 1600 } },
        { slot: 'Ring 2', candidate: { SpiritUnreserved: 10, CombinedDPS: 950, TotalDPS: 950 } },
      ],
    }),
  );
  assert.ok(out.slots[0].presentation.score > out.slots[1].presentation.score);
  assert.equal(out.recommended_slot, 'Ring 2');
});

test('an upgrade beats a downgrade even when the downgrade is listed first', () => {
  const out = evaluate(fakeHost({ slots: [{ slot: 'Ring 1', candidate: { CombinedDPS: 700, TotalDPS: 700 } }, { slot: 'Ring 2', candidate: { TotalEHP: 10500 } }] }));
  assert.equal(out.recommended_slot, 'Ring 2');
  assert.match(out.slots[0].presentation.verdict, /DOWNGRADE/);
});

test('a slot PoB could not evaluate is shown as NOT_EVALUATED and never beats an evaluated one', () => {
  const out = evaluate(
    fakeHost({
      slots: [
        { slot: 'Ring 1', error: 'lua failed', slot_item: { title: 'Kept Ring' } },
        { slot: 'Ring 2', candidate: null },
        { slot: 'Ring 3', candidate: { CombinedDPS: 500, TotalDPS: 500 } },
      ],
    }),
  );
  assert.deepEqual(out.slots.map((s) => s.presentation.verdict).slice(0, 2), ['NOT_EVALUATED', 'NOT_EVALUATED']);
  assert.equal(out.slots[0].presentation.baseline_line, 'Kept Ring');
  assert.deepEqual(out.slots[0].presentation.rows, []);
  assert.equal(out.recommended_slot, 'Ring 3');
});

test('when no slot could be evaluated the first one is still marked and the verdict says so', () => {
  const out = evaluate(fakeHost({ slots: [{ slot: 'Ring 1', error: 'x' }, { slot: 'Ring 2', error: 'y' }] }));
  assert.equal(out.recommended_slot, 'Ring 1');
  assert.equal(out.presentation.verdict, 'NOT_EVALUATED');
  assert.equal(out.slots.filter((s) => s.is_recommended).length, 1);
});

test('PoB answering no slots or nothing at all gives an empty result, not a crash', () => {
  const host = fakeHost({ compatible: ['Ring 1'] });
  host.dispatchBridge = ((orig) => (cmd, args) => (cmd === 'evaluate_item_slots' ? null : orig(cmd, args)))(host.dispatchBridge);
  const out = evaluate(host);
  assert.deepEqual(out.slots, []);
  assert.equal(out.recommended_slot, '');
  assert.deepEqual(out.presentation, {});
});

test('Weapon 2 is the off hand for shields, foci and quivers, a weapon otherwise', () => {
  const slotFor = (type) => evaluate(fakeHost({ item: { name: 'X', base_name: 'Y', type }, slots: [{ slot: 'Weapon 2', candidate: {} }] })).slots[0].product_slot;
  assert.equal(slotFor('Shield'), 'OFFHAND_1');
  assert.equal(slotFor('Focus'), 'OFFHAND_1');
  assert.equal(slotFor('Quiver'), 'OFFHAND_1');
  assert.equal(slotFor('Bow'), 'WEAPON_2');
  assert.equal(slotFor(''), 'WEAPON_2');
  // Type from the category when the item has none.
  const host = fakeHost({ item: { name: 'X' }, slots: [{ slot: 'Weapon 2', candidate: {} }] });
  host.dispatchBridge = ((orig) => (cmd, args) => (cmd === 'parse_item' ? { item: { name: 'X' }, category: 'Quiver', compatible_slots: ['Weapon 2'] } : orig(cmd, args)))(host.dispatchBridge);
  assert.equal(evaluate(host).slots[0].product_slot, 'OFFHAND_1');
});

test('all equipment slots map to product slots; unknown slots pass through', () => {
  const names = ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Belt', 'Amulet', 'Ring 1', 'Ring 2', 'Weapon 1', 'Weapon 2', 'Flask 1', 'Weapon 1 Swap'];
  const out = evaluate(fakeHost({ item: { name: 'X', type: 'Sword' }, slots: names.map((slot) => ({ slot, candidate: {} })) }));
  assert.deepEqual(
    out.slots.map((s) => s.product_slot),
    ['HELMET', 'BODY_ARMOUR', 'GLOVES', 'BOOTS', 'BELT', 'AMULET', 'RING_1', 'RING_2', 'WEAPON_1', 'WEAPON_2', 'Flask 1', 'Weapon 1 Swap'],
  );
});

test('jewel sockets are numbered in order of first appearance; the PoB id stays the product slot', () => {
  const out = evaluate(
    fakeHost({
      item: { name: 'Jewel', type: 'Jewel' },
      slots: [{ slot: 'Jewel 26725', candidate: {} }, { slot: 'Jewel 61834', candidate: {} }, { slot: 'Jewel 26725', candidate: { TotalEHP: 11000 } }, { slot: 'Jewel 7', candidate: {} }],
    }),
  );
  assert.deepEqual(out.slots.map((s) => s.label), ['Socket 1', 'Socket 2', 'Socket 1', 'Socket 3']);
  assert.deepEqual(out.slots.map((s) => s.product_slot), ['Jewel 26725', 'Jewel 61834', 'Jewel 26725', 'Jewel 7']);
});

test('names that only look like jewel sockets are not numbered', () => {
  const out = evaluate(fakeHost({ slots: ['Jewel', 'Jewel ', 'Jewel abc', 'Jewel 1a', 'jewel 5', 'Jewel -1'].map((slot) => ({ slot, candidate: {} })) }));
  assert.deepEqual(out.slots.map((s) => s.label), ['Jewel', 'Jewel ', 'Jewel abc', 'Jewel 1a', 'jewel 5', 'Jewel -1']);
});

test('a slot without a name becomes an empty string, not "undefined"', () => {
  const host = fakeHost({ compatible: ['Ring 1'] });
  host.dispatchBridge = ((orig) => (cmd, args) => (cmd === 'evaluate_item_slots' ? { baseline: { metrics: base() }, slots: [{ candidate: { metrics: base() } }] } : orig(cmd, args)))(host.dispatchBridge);
  const out = evaluate(host);
  assert.equal(out.slots[0].pob_slot, '');
  assert.equal(out.slots[0].label, '');
});

// --- evaluateItem: card rows ---

const rowsOf = (cand, baseline = base()) => evaluate(fakeHost({ baseline, slots: [{ slot: 'Ring 1', candidate: cand }] })).slots[0].presentation.rows;
const row = (rows, key) => rows.find((r) => r.key === key);

test('same item: damage and EHP rows show no change, nothing else is listed', () => {
  const rows = rowsOf({});
  assert.deepEqual(rows.map((r) => r.key), ['primary_offense', 'ehp']);
  assert.ok(rows.every((r) => r.direction === 'neutral' && r.absolute_delta === 0 && r.percent_delta === 0));
});

test('damage +10%: positive row with 10% change', () => {
  const r = row(rowsOf({ CombinedDPS: 1100, TotalDPS: 1100 }), 'primary_offense');
  assert.equal(r.direction, 'positive');
  assert.equal(r.absolute_delta, 100);
  assert.ok(Math.abs(r.percent_delta - 10) < 1e-9);
});

test('a negative value that rises shows a positive percent', () => {
  const r = row(rowsOf({ SpiritUnreserved: 72 }, base({ SpiritUnreserved: -59 })), 'spirit');
  assert.equal(r.direction, 'positive');
  assert.ok(r.percent_delta > 0, String(r.percent_delta));
});

test('main skill that came with the item that goes out: the damage is lost, not compared with another skill', () => {
  let slotOfSkill = 'Ring 1';
  const host = fakeHost({ slots: [{ slot: 'Ring 1', candidate: {} }] });
  host.dispatchBridge = ((orig) => (cmd, args) => {
    if (cmd !== 'evaluate_item_slots') return orig(cmd, args);
    const slot = { slot: 'Ring 1', candidate: { metrics: base({ CombinedDPS: 990, TotalDPS: 990 }), primary_skill_changed: true } };
    return { baseline: { metrics: base(), primary_skill: { source: 'Item:4:Thing', slot: slotOfSkill } }, slots: [slot] };
  })(host.dispatchBridge);
  const { presentation } = evaluate(host).slots[0];
  assert.equal(row(presentation.rows, 'primary_offense').percent_delta, -100);
  assert.ok(presentation.warnings.some((w) => w.code === 'MAIN_SKILL_INVALID'));
  // PoB names the slot of the skill by the weapon set; the comparison does not.
  slotOfSkill = 'Ring 1 Swap';
  assert.equal(row(evaluate(host).slots[0].presentation.rows, 'primary_offense').percent_delta, -100);
});

test('a main skill with no damage left shows -100%, not a missing row', () => {
  assert.equal(row(rowsOf({ CombinedDPS: undefined, TotalDPS: undefined }), 'primary_offense').percent_delta, -100);
});

test('largest hit taken uses the worst of the five and ignores zero values', () => {
  assert.equal(row(rowsOf({ ChaosMaximumHitTaken: 5500 }), 'worst_max_hit'), undefined, 'the worst one did not move');
  const lower = row(rowsOf({ ChaosMaximumHitTaken: 4000 }), 'worst_max_hit');
  assert.deepEqual([lower.cur, lower.cand, lower.direction], [5000, 4000, 'negative']);
  const zero = row(rowsOf({ PhysicalMaximumHitTaken: 0 }), 'worst_max_hit');
  assert.deepEqual([zero.cur, zero.cand], [5000, 6000]);
});

test('boots with +10% movement speed show a 10 point row (PoB keeps it as a multiplier)', () => {
  const r = row(rowsOf({ MovementSpeedMod: 1.2 }), 'movement_speed');
  assert.ok(r, 'movement row missing');
  assert.ok(Math.abs(r.absolute_delta - 10) < 1e-9);
  assert.equal(r.percent_delta, null);
  assert.equal(row(rowsOf({ MovementSpeedMod: 1.104 }), 'movement_speed'), undefined, 'a 0.4 point change is noise');
});

test('lower mana cost is good, higher mana cost is bad', () => {
  const b = base({ ManaCost: 20 });
  assert.equal(row(rowsOf({ ManaCost: 15 }, b), 'mana_cost').direction, 'positive');
  assert.equal(row(rowsOf({ ManaCost: 25 }, b), 'mana_cost').direction, 'negative');
  assert.equal(row(rowsOf({ ManaCost: 20.05 }, b), 'mana_cost'), undefined);
});

test('a lost resistance cap is listed even for a tiny drop, and comes with a warning', () => {
  const p = evaluate(fakeHost({ slots: [{ slot: 'Ring 1', candidate: { FireResist: 74.6 } }] })).slots[0].presentation;
  const r = row(p.rows, 'fire_res');
  assert.ok(r, 'fire row missing');
  assert.equal(r.cap_state, 'CAP_LOST');
  assert.ok(p.warnings.some((w) => w.code === 'RES_CAP_LOST' && w.metric === 'fire_res'));
  assert.deepEqual(p.resists.map((x) => x.key).sort(), ['chaos', 'cold', 'fire', 'lightning']);
});

test('core rows only appear when PoB reports them on both sides', () => {
  const rows = rowsOf({ Life: 2100, Mana: 500 });
  assert.ok(row(rows, 'life'));
  assert.equal(row(rows, 'mana'), undefined, 'mana missing in the baseline');
});

test('damage row is kept for a build with no damage only when it changes', () => {
  const zero = base({ CombinedDPS: 0, TotalDPS: 0 });
  assert.equal(row(rowsOf({ CombinedDPS: 0, TotalDPS: 0 }, zero), 'primary_offense'), undefined);
  const r = row(rowsOf({ CombinedDPS: 50, TotalDPS: 50 }, zero), 'primary_offense');
  assert.equal(r.percent_delta, null, 'no percent from zero');
});

test('item name: "?" and empty fall back to the base, then to "Item"', () => {
  const nameOf = (item) => evaluate(fakeHost({ item, slots: [{ slot: 'Ring 1', candidate: {} }] })).presentation.item_name;
  assert.equal(nameOf({ name: '?', base_name: 'Breach Ring' }), 'Breach Ring');
  assert.equal(nameOf({ name: '', base_name: 'Breach Ring' }), 'Breach Ring');
  assert.equal(nameOf({}), 'Item');
  assert.equal(nameOf({ name: 'Golem Finger', base_name: 'Breach Ring' }), 'Golem Finger');
});

test('NOT_VIABLE (attribute requirement) is ranked below a sidegrade', () => {
  const out = evaluate(
    fakeHost({
      baseline: base({ Str: 100, StrReq: 90 }),
      slots: [{ slot: 'Ring 1', candidate: { CombinedDPS: 1500, TotalDPS: 1500, Str: 60, StrReq: 90 } }, { slot: 'Ring 2', candidate: { Str: 100, StrReq: 90 } }],
    }),
  );
  assert.equal(out.slots[0].presentation.verdict, 'NOT_VIABLE');
  assert.equal(out.recommended_slot, 'Ring 2');
});

test('output carries build info and timings', () => {
  const out = evaluate(fakeHost({ slots: [{ slot: 'Ring 1', candidate: {} }] }), { context: 'BOSS' });
  assert.deepEqual(out.build, { path: 'C:/b/build.xml', context: 'BOSS', item_set: 'Main', tree_set: 'Tree', reloaded: false });
  assert.ok(out.timings.total_ms >= 0 && out.timings.parse_ms >= 0);
  const noCtx = evaluateItem(fakeHost({ slots: [{ slot: 'Ring 1', candidate: {} }] }), { buildInfo: BUILD_INFO }, { item_raw: RING });
  assert.equal(noCtx.build.context, 'MAP');
});

// --- cache ---

test('cache: the same item, build and context is answered without asking PoB again', () => {
  const cache = new ItemEvaluationCache();
  const host = fakeHost({ slots: [{ slot: 'Ring 1', candidate: {} }] });
  const a = evaluate(host, {}, cache);
  const calls = host.calls.length;
  const b = evaluate(host, {}, cache);
  assert.equal(a, b);
  assert.equal(host.calls.length, calls);
  evaluate(host, { context: 'BOSS' }, cache);
  assert.ok(host.calls.length > calls, 'another context must be evaluated again');
  evaluate(host, {}, cache, { ...META, identityKey: 'other build' });
  assert.ok(host.calls.length > calls + 3, 'another build must be evaluated again');
});

test('cache: invalidate clears it; it keeps at most 64 entries, dropping the oldest', () => {
  const cache = new ItemEvaluationCache();
  for (let i = 0; i < 65; i++) cache.set('k' + i, i);
  assert.equal(cache.get('k0'), null);
  assert.equal(cache.get('k1'), 1);
  assert.equal(cache.get('k64'), 64);
  assert.equal(cache._map.size, 64);
  cache.invalidate();
  assert.equal(cache.get('k64'), null);
});

test('cache: errors are not cached', () => {
  const cache = new ItemEvaluationCache();
  const bad = fakeHost({ parseError: new Error('boom') });
  assert.throws(() => evaluate(bad, { item_raw: BOW }, cache));
  const good = fakeHost({ slots: [{ slot: 'Weapon 1', candidate: {} }] });
  assert.equal(evaluate(good, { item_raw: BOW }, cache).recommended_slot, 'Weapon 1');
});

for (const { name, fn } of tests) {
  try {
    await fn();
  } catch (err) {
    errors++;
    console.log(`ERRO: ${name}\n  ${String(err?.message ?? err).split('\n').join('\n  ')}`);
  }
}
const checked = tests.length;
console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Upgrader (avaliação): ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
