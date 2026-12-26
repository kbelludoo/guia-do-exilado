// 50 = same as equipped; BALANCED: damage weighs 0.35/12%, EHP 0.25/10%, times 1.35 and 50. Usage: npm run test:verdict
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { judgeSlot, resolvePrimaryMetric } = require('../main/src/pob/pob-verdict.cjs');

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

const BUILD = { main_skill_identity: { skill_id: 'IceShotPlayer', skill_name: 'Ice Shot', damage_owner: 'PLAYER' }, full_dps_skills: [] };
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
const judge = (cand, item = {}) => judgeSlot({ buildInfo: BUILD, baselineRaw: base(), candidateRaw: base(cand), item });

test('same item: sidegrade, score 50', () => {
  const r = judge({});
  assert.equal(r.verdict, 'SIDEGRADE');
  assert.equal(r.score, 50);
});

test('+10% damage: 50 + 0.35*(10/12)*1.35*50 = 69.7, meaningful upgrade', () => {
  const r = judge({ CombinedDPS: 1100, TotalDPS: 1100 });
  assert.equal(r.score, 69.7);
  assert.equal(r.verdict, 'MEANINGFUL_UPGRADE');
});

test('-6.5% damage: 37.2, meaningful downgrade (the in-game Victory Bane case)', () => {
  const r = judge({ CombinedDPS: 935, TotalDPS: 935 });
  assert.equal(r.score, 37.2);
  assert.equal(r.verdict, 'MEANINGFUL_DOWNGRADE');
});

test('damage change under 1% counts as no change', () => {
  const r = judge({ CombinedDPS: 1005, TotalDPS: 1005 });
  assert.equal(r.score, 50);
  assert.equal(r.verdict, 'SIDEGRADE');
});

test('+3% EHP: 50 + 0.25*0.3*1.35*50 = 55.1, minor upgrade', () => {
  const r = judge({ TotalEHP: 10300 });
  assert.equal(r.score, 55.1);
  assert.equal(r.verdict, 'MINOR_UPGRADE');
});

test('resistance cap lost holds +10% damage at sidegrade (ceiling 52.9)', () => {
  const r = judge({ CombinedDPS: 1100, TotalDPS: 1100, FireResist: 70 });
  assert.equal(r.verdict, 'SIDEGRADE');
  assert.equal(r.score, 52.9);
  assert.deepEqual(r.warnings.map((w) => w.code), ['RES_CAP_LOST']);
});

test('real gain and real loss: an upgrade score becomes a sidegrade', () => {
  // -10% damage, +12% EHP: 0.35*(-10/12) + 0.25*1 = -0.0417 -> 47.2, then the conflict reads it as 50.
  const r = judge({ CombinedDPS: 900, TotalDPS: 900, TotalEHP: 11200 });
  assert.equal(r.verdict, 'SIDEGRADE');
  assert.equal(r.score, 50);
});

test('real gain and real loss never soften a downgrade', () => {
  const r = judge({ CombinedDPS: 800, TotalDPS: 800, TotalEHP: 10400 });
  assert.equal(r.verdict, 'MEANINGFUL_DOWNGRADE');
});

test('mana cost a little over regeneration: a warning, never a verdict', () => {
  const run = (cur, cand) =>
    judgeSlot({
      buildInfo: BUILD,
      baselineRaw: base({ ManaPerSecondCost: cur, ManaRegenRecovery: 60 }),
      candidateRaw: base({ ManaPerSecondCost: cand, ManaRegenRecovery: 60, CombinedDPS: 1300, TotalDPS: 1300 }),
      item: {},
    });
  const short = run(50, 60.1);
  assert.deepEqual(short.warnings.map((w) => [w.code, w.values]), [['RESOURCE_SHORT', { cand: 60.1, cap: 60 }]]);
  assert.equal(short.verdict, run(50, 55).verdict, 'same verdict as with enough mana');
  assert.equal(run(50, 60 / 0.95).warnings[0].code, 'RESOURCE_SHORT', '95% covered');
  assert.equal(run(50, 64).warnings[0].code, 'RESOURCE_FAILURE');
  assert.equal(run(61, 70).verdict, 'NOT_VIABLE', 'a little short before, runs out now');
  assert.deepEqual(run(70, 80).warnings, [], 'already ran out before');
  assert.deepEqual(run(61, 62).warnings, []);
});

test('mana cost over regeneration: not viable', () => {
  const r = judgeSlot({
    buildInfo: BUILD,
    baselineRaw: base({ ManaPerSecondCost: 50, ManaRegenRecovery: 60 }),
    candidateRaw: base({ ManaPerSecondCost: 70, ManaRegenRecovery: 60, CombinedDPS: 1300, TotalDPS: 1300 }),
    item: {},
  });
  assert.equal(r.verdict, 'NOT_VIABLE');
  assert.equal(r.warnings[0].code, 'RESOURCE_FAILURE');
});

test('item level above the character: not viable', () => {
  const r = judgeSlot({ buildInfo: BUILD, baselineRaw: base({ CharacterLevel: 80 }), candidateRaw: base({ CharacterLevel: 80 }), item: { level_req: 90 } });
  assert.equal(r.verdict, 'NOT_VIABLE');
  assert.equal(r.warnings[0].code, 'EQUIP_REQUIREMENT_NOT_MET');
  assert.equal(r.warnings[0].metric, 'level');
});

test('the item itself lacks Strength: one warning, not also "other items"', () => {
  const r = judgeSlot({
    buildInfo: BUILD,
    baselineRaw: base({ Str: 100, StrReq: 90 }),
    candidateRaw: base({ Str: 95, StrReq: 120 }),
    item: { req_str: 120 },
  });
  assert.equal(r.verdict, 'NOT_VIABLE');
  assert.deepEqual(r.warnings.map((w) => w.code), ['EQUIP_REQUIREMENT_NOT_MET']);
});

test('a requirement the equipped item already misses by as much is not blamed on the new item', () => {
  const swap = (equipped, item, over = {}) => judgeSlot({ buildInfo: BUILD, baselineRaw: base({ Dex: 82, ReqDex: 86, CharacterLevel: 80 }), candidateRaw: base({ Dex: 82, ReqDex: 86, CharacterLevel: 80, ...over }), item, equipped });
  assert.deepEqual(swap({ req_dex: 86 }, { req_dex: 86 }).warnings, []);
  assert.deepEqual(swap({ req_dex: 90 }, { req_dex: 86 }).warnings, []);
  assert.deepEqual(swap({ level_req: 85 }, { level_req: 85 }).warnings, []);
  assert.equal(swap({ req_dex: 86 }, { req_dex: 95 }).warnings[0].code, 'EQUIP_REQUIREMENT_NOT_MET');
  assert.equal(swap({ req_dex: 86 }, { req_dex: 86 }, { Dex: 70 }).warnings[0].code, 'EQUIP_REQUIREMENT_NOT_MET');
  assert.equal(swap({}, { req_dex: 86 }).warnings[0].code, 'EQUIP_REQUIREMENT_NOT_MET');
});

test('another equipped item loses its Strength: the "other items" warning stays', () => {
  const r = judgeSlot({ buildInfo: BUILD, baselineRaw: base({ Str: 100, StrReq: 90 }), candidateRaw: base({ Str: 80, StrReq: 90 }), item: {} });
  assert.deepEqual(r.warnings.map((w) => w.code), ['ATTRIBUTE_REQUIREMENT_LOST']);
});

test('missing effective HP: uncertain, never a guess', () => {
  const r = judge({ TotalEHP: null, CombinedDPS: 1300, TotalDPS: 1300 });
  assert.equal(r.verdict, 'UNCERTAIN');
});

test('resistances come back with the cap state the card shows', () => {
  const r = judge({ FireResist: 70, ColdResist: 80 });
  const fire = r.resists.find((x) => x.key === 'fire');
  assert.deepEqual([fire.cur, fire.cand, fire.cap, fire.state], [75, 70, 75, 'CAP_LOST']);
  assert.equal(r.resists.length, 4);
});

test('damage metric: hit build uses TotalDPS', () => {
  assert.equal(resolvePrimaryMetric(BUILD, base()).field, 'TotalDPS');
});

test('damage metric: hit plus a material ignite uses CombinedDPS', () => {
  assert.equal(resolvePrimaryMetric(BUILD, base({ CombinedDPS: 1024, IgniteDPS: 24 })).field, 'CombinedDPS');
});

test('damage metric: ignite-dominant build uses IgniteDPS', () => {
  assert.equal(resolvePrimaryMetric(BUILD, base({ CombinedDPS: 1100, TotalDPS: 100, IgniteDPS: 1000 })).field, 'IgniteDPS');
});

test('damage metric: minion build reads the minion table', () => {
  const minion = { main_skill_identity: { skill_id: 'x', damage_owner: 'MINION' } };
  assert.equal(resolvePrimaryMetric(minion, { 'Minion.CombinedDPS': 500 }).field, 'Minion.CombinedDPS');
});

test('damage metric: a minion army with several skills in Full DPS uses the total', () => {
  const army = (skills) => ({ main_skill_identity: { skill_id: 'x', damage_owner: 'MINION' }, full_dps_skills: skills });
  const metrics = { 'Minion.CombinedDPS': 500, FullDPS: 2000 };
  assert.equal(resolvePrimaryMetric(army(['a', 'b']), metrics).field, 'FullDPS');
  assert.equal(resolvePrimaryMetric(army(['a']), metrics).field, 'Minion.CombinedDPS');
  assert.equal(resolvePrimaryMetric(army(['a', 'b']), { ...metrics, FullDPS: 0 }).field, 'Minion.CombinedDPS');
  assert.equal(resolvePrimaryMetric(army(['a']), { ...metrics, 'Minion.CombinedDPS': 0 }).field, 'FullDPS', 'a minion that deals nothing');
});

// Viper Strike (per-use, showAverage): the scored hit barely moves while the poison drops 11% (real PoB2 numbers).
const viper = (hit, combined, poison, dotTotal, over = {}) =>
  base({ TotalDPS: hit, CombinedDPS: combined, AverageDamage: combined, PoisonDPS: poison, TotalDotDPS: dotTotal, TotalDot: 0, ...over });
const VIPER = { main_skill_identity: { skill_id: 'ViperStrikePlayer', skill_name: 'Viper Strike', damage_owner: 'PLAYER' }, full_dps_skills: [] };

test('per-use skill: poison down while the hit stays is UNCERTAIN, not an upgrade', () => {
  const r = judgeSlot({
    buildInfo: VIPER,
    baselineRaw: viper(13044.83, 3973.21, 192897.98, 199511.45, { FireResist: 60 }),
    candidateRaw: viper(13044.83, 3973.21, 171545.72, 177133.55, { FireResist: 75 }),
    item: {},
  });
  assert.equal(r.primaryField, 'TotalDPS');
  assert.equal(r.verdict, 'UNCERTAIN');
});

test('per-use skill: hit and poison moving together keeps the verdict', () => {
  const r = judgeSlot({
    buildInfo: VIPER,
    baselineRaw: viper(13044.83, 3973.21, 192897.98, 199511.45),
    candidateRaw: viper(13676.82, 4165.7, 197356.81, 204117.94),
    item: {},
  });
  assert.equal(r.verdict, 'MINOR_UPGRADE');
});

test('ailment-scored build: a material hit moving the other way is UNCERTAIN', () => {
  const r = judgeSlot({
    buildInfo: BUILD,
    baselineRaw: base({ CombinedDPS: 1100, TotalDPS: 100, IgniteDPS: 1000 }),
    candidateRaw: base({ CombinedDPS: 1350, TotalDPS: 400, IgniteDPS: 950 }),
    item: {},
  });
  assert.equal(r.primaryField, 'IgniteDPS');
  assert.equal(r.verdict, 'UNCERTAIN');
});

const spirit = (before, after, quest = 0) => {
  const own = quest ? { QuestSpiritMissing: quest } : {};
  const r = judgeSlot({ buildInfo: BUILD, baselineRaw: base({ SpiritUnreserved: before, ...own }), candidateRaw: base({ TotalDPS: 1500, CombinedDPS: 1500, SpiritUnreserved: after, ...own }), item: {} });
  const w = r.warnings.find((x) => x.code.startsWith('SPIRIT_SHORTAGE'));
  return { code: w?.code, missing: w?.values.cand, upgrade: /UPGRADE/.test(r.verdict) };
};

test('spirit: an item that leaves too little says how much and is at most a sidegrade', () => {
  assert.deepEqual(spirit(20, -14.2), { code: 'SPIRIT_SHORTAGE', missing: 15, upgrade: false });
});

test('spirit: enough left, or already short before the swap, gives no warning', () => {
  assert.deepEqual(spirit(20, 0), { code: undefined, missing: undefined, upgrade: true });
  assert.deepEqual(spirit(-5, -40), { code: undefined, missing: undefined, upgrade: true });
});

test('spirit: without the quest rewards in PoB the shortage is only a possibility', () => {
  assert.deepEqual(spirit(-59, -184, 110), { code: 'SPIRIT_SHORTAGE_UNVERIFIED', missing: 74, upgrade: true });
  assert.equal(spirit(-59, -100, 110).code, undefined);
  assert.equal(spirit(-300, -340, 110).code, undefined);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `veredito do comparador: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
