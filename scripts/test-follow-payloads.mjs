// What the main window may send to the Alt+B card: valid, invalid and hostile shapes. Usage: node --no-warnings scripts/test-follow-payloads.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validCardState, cleanFollowNotice, MAX_STAGES } = require('../main/src/follow/follow-payloads.cjs');
const pobFollow = require('../main/src/follow/pob-follow.cjs');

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

const stages = (n) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), title: `Stage ${i + 1}`, groups: [], items: [] }));
const state = (over = {}) => ({ build: { id: 'b1', name: 'Build', stages: stages(3) }, current: 0, level: 10, starts: [1, 20, 40], bases: [-1, 0, 1], here: 0, ...over });
// The card state crosses IPC by structured clone, which drops prototypes, getters and functions.
const overIpc = (v) => structuredClone(v);

test('a normal state, a state with no build and the limits are accepted', () => {
  assert.equal(validCardState(state()), true);
  assert.equal(validCardState({ build: null, current: -1, level: null, starts: [], bases: [] }), true);
  assert.equal(validCardState(state({ build: { stages: stages(MAX_STAGES) }, starts: new Array(MAX_STAGES).fill(null) })), true);
  assert.equal(validCardState(state({ build: { stages: [] }, starts: [] })), true);
});

test('one stage or one start over the limit is refused', () => {
  assert.equal(validCardState(state({ build: { stages: stages(MAX_STAGES + 1) } })), false);
  assert.equal(validCardState(state({ starts: new Array(MAX_STAGES + 1).fill(1) })), false);
  assert.equal(validCardState(state({ bases: new Array(MAX_STAGES + 1).fill(0) })), false);
  assert.equal(validCardState(state({ bases: undefined })), false);
});

test('not an object: refused', () => {
  for (const v of [null, undefined, 0, 1, '', 'state', true, Symbol('x'), () => state()]) assert.equal(validCardState(v), false, String(v?.toString?.() ?? v));
});

test('wrong types for build and starts are refused', () => {
  for (const build of [undefined, 'x', 5, true, [], { stages: 'abc' }, { stages: { length: 2 } }, { stages: null }, {}])
    assert.equal(validCardState(state({ build })), false, JSON.stringify(build) ?? 'undefined');
  for (const starts of [undefined, null, 'abc', 5, { length: 0 }, { 0: 1, length: 1 }, new Set([1])]) assert.equal(validCardState(state({ starts })), false, String(starts));
  const missing = state();
  delete missing.starts;
  assert.equal(validCardState(missing), false);
  const noBuild = state();
  delete noBuild.build;
  assert.equal(validCardState(noBuild), false);
});

test('huge arrays are refused without walking them', () => {
  const sparse = [];
  sparse.length = 2 ** 32 - 1;
  const t0 = performance.now();
  assert.equal(validCardState(state({ starts: sparse })), false);
  assert.equal(validCardState(state({ build: { stages: sparse } })), false);
  assert.equal(validCardState(state({ starts: new Array(1_000_000).fill(0) })), false);
  assert.ok(performance.now() - t0 < 200, 'took too long');
});

test('typed arrays and array-likes are not arrays', () => {
  assert.equal(validCardState(state({ starts: new Int32Array(3) })), false);
  assert.equal(validCardState(state({ build: { stages: new Uint8Array(2) } })), false);
});

test('prototype pollution keys: refused or harmless, and nothing leaks into Object.prototype', () => {
  const polluted = JSON.parse('{"__proto__": {"build": null, "starts": [], "bases": []}}');
  assert.equal(validCardState(polluted), false, 'inherited-looking keys from JSON must not count');
  const both = JSON.parse('{"build": null, "starts": [], "bases": [], "__proto__": {"isAdmin": true}, "constructor": {"prototype": {"x": 1}}}');
  assert.equal(validCardState(both), true);
  const nested = JSON.parse('{"build": {"stages": [], "__proto__": {"stages": [1]}}, "starts": [], "bases": []}');
  assert.equal(validCardState(nested), true);
  assert.equal(validCardState(overIpc(nested)), true);
  assert.equal({}.isAdmin, undefined);
  assert.equal({}.x, undefined);
  assert.equal({}.stages, undefined);
  assert.equal({}.build, undefined);
});

test('a build whose own prototype says "stages" is refused once it crosses IPC', () => {
  const sneaky = { build: Object.create({ stages: [] }), starts: [], bases: [] };
  assert.equal(validCardState(overIpc(sneaky)), false);
});

test('the check does not change what it checks', () => {
  const s = state();
  const before = JSON.stringify(s);
  validCardState(s);
  assert.equal(JSON.stringify(s), before);
  const frozen = Object.freeze({ build: Object.freeze({ stages: Object.freeze(stages(2)) }), starts: Object.freeze([1, 2]), bases: Object.freeze([-1, 0]) });
  assert.equal(validCardState(frozen), true);
});

test('stage contents are not inspected (the card renders them as text)', () => {
  assert.equal(validCardState(state({ build: { stages: [null, 5, 'x', { title: '<img src=x onerror=alert(1)>' }] }, starts: ['a', {}, -1, NaN] })), true);
});

// The card refuses more than MAX_STAGES, so the PoB import must never produce more, or the card would never update.
test('every build the PoB import can produce fits on the card', () => {
  const n = MAX_STAGES + 5;
  const sets = Array.from({ length: n }, (_, i) => `<SkillSet id="${i + 1}" title="Etapa ${i + 1}"/>`).join('');
  const specs = Array.from({ length: n }, (_, i) => `<Spec title="Etapa ${i + 1}" nodes="${i + 1}" classId="2" ascendClassId="1" treeVersion="0_4"/>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><PathOfBuilding2><Build className="Ranger" ascendClassName="Pathfinder" level="90"/><Tree activeSpec="1">${specs}</Tree><Skills activeSkillSet="1">${sets}</Skills><Items activeItemSet="1"/></PathOfBuilding2>`;
  const build = pobFollow.buildFromPobXml(xml, { id: 'long', importedAt: 1 });
  assert.equal(build.stages.length, MAX_STAGES, 'the import does not stop at MAX_STAGES');
  assert.equal(build.stages.at(-1).title, `Etapa ${MAX_STAGES}`);
  const card = { build: { ...build, stages: build.stages }, current: 0, level: 1, starts: build.stages.map(() => null), bases: build.stages.map(() => -1), here: 0 };
  assert.equal(validCardState(overIpc(card)), true, `a ${n}-stage build is refused by the card`);
});

// --- cleanFollowNotice: the stage notice (cases not in test-follow.mjs) ---

test('notice: hostile shapes are cleaned, never passed through', () => {
  const n = cleanFollowNotice(
    JSON.parse('{"level": 12, "__proto__": {"evil": 1}, "addedGems": {"0": "x", "length": 1}, "groups": [{"skill": "s", "supports": ["a"], "isNew": true}, 5, "x", null], "iconGem": ["a"], "stageTitle": null}'),
  );
  assert.deepEqual(n.addedGems, []);
  assert.deepEqual(n.groups, [{ skill: 's', isNew: true, supports: ['a'] }]);
  assert.equal(n.iconGem, 'a');
  assert.equal(n.stageTitle, '');
  assert.equal(n.evil, undefined);
  assert.equal({}.evil, undefined);
});

// String() on an object whose toString is not a function throws; the follow:notify handler must clean it instead.
test('notice: a text field holding an odd object is cleaned, not thrown on', () => {
  const odd = structuredClone({ toString: 1 });
  assert.doesNotThrow(() => cleanFollowNotice({ level: 12, buildName: odd }));
  assert.doesNotThrow(() => cleanFollowNotice({ level: 12, groups: [{ skill: odd }] }));
});

test('notice: long lists and texts are cut, numbers are rounded', () => {
  const n = cleanFollowNotice({ level: 12.6, addedGems: Array.from({ length: 1000 }, (_, i) => 'g' + i), removedGems: ['y'.repeat(5000)], addedNodes: '7.4', groups: new Array(500).fill({ skill: 's' }) });
  assert.equal(n.level, 13);
  assert.equal(n.addedGems.length, 30);
  assert.equal(n.removedGems[0].length, 200);
  assert.equal(n.addedNodes, 7);
  assert.equal(n.groups.length, 30);
});

test('notice: Infinity, NaN and objects as the level are refused', () => {
  for (const level of [Infinity, -Infinity, NaN, undefined, {}]) assert.equal(cleanFollowNotice({ level }), null, String(level));
});

// Number([]) is 0, the same trap as null and ''.
test('notice: an empty array is not level 0', () => {
  assert.equal(cleanFollowNotice({ level: [] }), null);
  assert.equal(cleanFollowNotice({ level: 30, toLevel: [] }).toLevel, null);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `Seguir build (dados do card e do aviso): ${checked} testes ok.`);
process.exit(errors ? 1 : 0);
