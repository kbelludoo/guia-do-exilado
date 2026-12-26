'use strict';

/** Player-facing verdict (BALANCED profile): primary metric, resist caps, requirement gates, guardrails, 0-100 score. */

const ELEMENTS = ['fire', 'cold', 'lightning', 'chaos'];
const ELEMENTAL = new Set(['fire', 'cold', 'lightning']);
const POB_ELEMENT = { fire: 'Fire', cold: 'Cold', lightning: 'Lightning', chaos: 'Chaos' };

const OFFENSE_EPS = 0.5;
const SPIRIT_EPS = 0.05;
const UNEXPLAINED_DELTA_RATIO = 0.05;
const MATERIAL_HIT_SHARE = 0.15;
const OFFENSE_NOISE_FLOOR_PCT = 1.0;
const SKILL_COLLAPSE = 1.0;
const AT_CAP_EPSILON = 0.05;
const RESOURCE_EPS = 0.01;
// Share of the mana cost that regeneration must cover for the skill to still be usable.
const MANA_COVERAGE = 0.95;
const ATTR_EPS = 0.05;

const SCORE = { equivalent: 50, useful: 60, minorUpgrade: 53, minorDowngrade: 47, meaningfulDowngrade: 40 };
const WEIGHTS = { primary_offense: 0.35, ehp: 0.25, max_hit: 0.1, res_cap: 0.2, movement: 0.05, chaos_res: 0.05, res_flex: 0.05 };
const SCALES = { primary_offense: 12, ehp: 10, max_hit: 10, movement: 8, chaos_res: 25, res_flex: 12 };

const MINOR_UPGRADE_CEILING = 59.0;
const SIDEGRADE_CEILING = 52.9;
const CAP_LOSS_DOWNGRADE_CEILING = 47.0;
const NOT_VIABLE_CEILING = 25.0;
const LEGACY_MILD_DEFICIT_CEILING = 72.0;
const RES_MATERIAL_DEFICIT_POINTS = 5.0;
const GUARDRAILS = {
  BUILD_INVALID: { ceiling: 0, notViable: true },
  MAIN_SKILL_INVALID: { ceiling: 15, notViable: true },
  RESOURCE_FAILURE: { ceiling: NOT_VIABLE_CEILING, notViable: true },
  ATTRIBUTE_REQUIREMENT_LOST: { ceiling: NOT_VIABLE_CEILING, notViable: true },
  EQUIP_REQUIREMENT_NOT_MET: { ceiling: NOT_VIABLE_CEILING, notViable: true },
  RES_CAP_LOST: { ceiling: SIDEGRADE_CEILING, notViable: false },
  SPIRIT_SHORTAGE: { ceiling: SIDEGRADE_CEILING, notViable: false },
  RES_DEFICIT_WORSENED_MATERIAL: { ceiling: MINOR_UPGRADE_CEILING, notViable: false },
  RES_DEFICIT_WORSENED: { ceiling: LEGACY_MILD_DEFICIT_CEILING, notViable: false },
  REQUIRED_DEFENCE_THRESHOLD: { ceiling: MINOR_UPGRADE_CEILING, notViable: false },
};

const IMPACT = { offense: 3, defense: 3, recovery: 3, recoveryPool: 0.5, movement: SCALES.movement };
const MIN_LIFE_POOL = 1.0;

/** Best first; the replacement slot shown first is the best of these. */
const PUBLIC_VERDICT_ORDER = {
  MEANINGFUL_UPGRADE: 0,
  MINOR_UPGRADE: 1,
  SIDEGRADE: 2,
  UNCERTAIN: 3,
  MINOR_DOWNGRADE: 4,
  MEANINGFUL_DOWNGRADE: 5,
  NOT_VIABLE: 6,
  NOT_EVALUATED: 7,
};

function num(raw, field) {
  if (!raw || typeof raw !== 'object' || !(field in raw)) return null;
  const val = raw[field];
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const zero = (raw, field) => num(raw, field) ?? 0;
const clampUnit = (v) => Math.max(-1, Math.min(1, v));
const round1 = (v) => Math.round(v * 10) / 10;

function offenseOutputs(metrics, prefix, hasFullSkills) {
  const m = (f) => zero(metrics, prefix + f);
  const ailments = { Ignite: m('IgniteDPS'), Poison: m('PoisonDPS'), Bleed: m('BleedDPS') };
  return {
    combined: m('CombinedDPS'),
    full: hasFullSkills ? m('FullDPS') : 0,
    hit: m('TotalDPS'),
    dot: m('TotalDot'),
    fullDot: hasFullSkills ? m('FullDotDPS') : 0,
    average: m('AverageDamage'),
    ailments,
    ailmentTotal: ailments.Ignite + ailments.Poison + ailments.Bleed,
  };
}

function resolvePrimaryMetric(buildInfo, metrics) {
  const info = buildInfo || {};
  const id = info.main_skill_identity || {};
  const known = !!(id.skill_id || id.skill_name || info.main_skill);
  const owner = String(id.damage_owner || 'PLAYER');
  const prefix = owner === 'MINION' ? 'Minion.' : '';
  const fullSkills = Array.isArray(info.full_dps_skills) ? info.full_dps_skills.filter((s) => String(s).trim()) : [];
  const o = offenseOutputs(metrics, prefix, fullSkills.length > 0);
  const identified = known ? 'high' : 'low';
  const pick = (field, confidence, unresolved = false, extra = {}) => ({ field: prefix + field, confidence, unresolved, owner, ...extra });

  if (owner === 'PLAYER' && fullSkills.length && metrics && 'FullDPS' in metrics) return pick('FullDPS', identified);
  // Full DPS (PoB reports it on the player) measures the army, or stands in for a selected minion that deals nothing.
  if (owner === 'MINION' && (fullSkills.length >= 2 || (fullSkills.length && o.combined <= OFFENSE_EPS)) && zero(metrics, 'FullDPS') > OFFENSE_EPS) return { ...pick('FullDPS', identified), field: 'FullDPS' };
  if (owner === 'MINION') return o.combined > 0 ? pick('CombinedDPS', identified) : pick('CombinedDPS', 'low', true);
  // An effect that deals no damage (an ammo load, for one): PoB's figure for it is not damage.
  if ((id.ammo_load_effect || id.damage_target === false) && (o.combined > 0 || o.hit > 0)) return pick('CombinedDPS', 'low', true);
  const nothing = [o.combined, o.full, o.hit, o.dot, o.fullDot, o.ailmentTotal].every((v) => v <= 0);
  if (metrics && nothing) return pick('CombinedDPS', 'low', true);
  const mainZero = ['CombinedDPS', 'TotalDPS', 'TotalDot', 'FullDotDPS'].every((f) => zero(metrics, f) <= OFFENSE_EPS);
  if (mainZero && o.full > OFFENSE_EPS && fullSkills.length >= 2) return pick('FullDPS', identified);
  return resolveByComposition(o, id, owner, known, identified, pick);
}

function resolveByComposition(o, id, owner, known, identified, pick) {
  // PoB's showAverage CombinedDPS is damage per hit, not per second.
  const differs = (a, b) => Math.abs(a - b) > Math.max(1e-6, b * 1e-6);
  if ((id.show_average || (o.combined > 0 && o.hit > 0 && differs(o.hit, o.combined))) && o.combined > 0 && !differs(o.combined, o.average)) {
    return pick('TotalDPS', identified, false, { perUse: true });
  }
  if (o.ailmentTotal > 0 && o.dot > 0 && owner === 'PLAYER') return pick('CombinedDPS', 'low', true);
  if (o.ailmentTotal > 0 && owner === 'PLAYER') {
    const dominant = Object.keys(o.ailments).reduce((a, b) => (o.ailments[b] > o.ailments[a] ? b : a));
    const noHit = Boolean(id.stat_set_no_hit_damage);
    if (noHit && o.ailments[dominant] > OFFENSE_EPS) return pick(`${dominant}DPS`, identified, false, { ailment: dominant, noHit });
    const materialHit = o.combined > 0 && o.hit >= o.combined * MATERIAL_HIT_SHARE;
    if (o.ailments[dominant] > o.hit && !materialHit) return pick(`${dominant}DPS`, identified, false, { ailment: dominant, noHit });
    if (o.combined > 0) return pick('CombinedDPS', identified);
  }
  const dot = Math.max(o.dot, o.fullDot);
  const hit = o.hit > 0 ? o.hit : o.combined;
  const dotField = o.fullDot >= o.dot ? 'FullDotDPS' : 'TotalDot';
  const dotConfidence = dotField === 'FullDotDPS' ? 'low' : identified;
  if (dot > 0 && hit > 0 && dot >= hit * 0.6 && o.combined > 0 && dot >= o.combined * 0.45) return pick(dotField, dotConfidence);
  if (o.hit > 0 && dot < hit * 0.15) {
    const unexplained = o.combined - o.hit - o.dot - o.ailmentTotal;
    if (o.combined > o.hit && unexplained > Math.max(OFFENSE_EPS, o.hit * UNEXPLAINED_DELTA_RATIO)) return pick('CombinedDPS', 'low', true);
    return pick('TotalDPS', identified);
  }
  if (dot > 0 && hit <= 0) return pick(dotField, dotConfidence);
  if (known && (hit > 0 || dot > 0)) return pick('CombinedDPS', 'high');
  return pick('CombinedDPS', 'low');
}

function entry(cur, cand) {
  if (cur === null || cand === null) return { current: cur, candidate: cand, absolute_delta: null, percent_delta: null, missing: true };
  return { current: cur, candidate: cand, absolute_delta: cand - cur, percent_delta: cur !== 0 ? (cand / cur - 1) * 100 : null, missing: false };
}

function worstMaxHit(raw) {
  let worst = null;
  for (const f of ['PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken', 'ChaosMaximumHitTaken']) {
    const v = num(raw, f);
    if (v !== null && (worst === null || v < worst)) worst = v;
  }
  return worst;
}

function buildMetricProfile(cur, cand, primaryField) {
  const pair = (f) => entry(num(cur, f), num(cand, f));
  const profile = {
    primary_offense: pair(primaryField),
    ehp: pair('TotalEHP'),
    worst_max_hit: entry(worstMaxHit(cur), worstMaxHit(cand)),
    life: pair('Life'),
    energy_shield: pair('EnergyShield'),
    movement_speed: pair('MovementSpeedMod'),
    chaos_res: pair('ChaosResist'),
  };
  for (const el of ['fire', 'cold', 'lightning']) profile[`${el}_max_hit`] = pair(`${POB_ELEMENT[el]}MaximumHitTaken`);
  // Under 1% counts as no change.
  const off = profile.primary_offense;
  off.kind = off.percent_delta !== null && Math.abs(off.percent_delta) < OFFENSE_NOISE_FLOOR_PCT ? 'MEASURED_ZERO' : 'MEASURED';
  return profile;
}

function effectiveCap(raw, el) {
  const p = POB_ELEMENT[el];
  const explicit = num(raw, `${p}ResistMax`);
  if (explicit !== null && explicit > 0) return explicit;
  const resist = num(raw, `${p}Resist`);
  if (resist === null) return null;
  return resist + (num(raw, `${p}Missing`) || num(raw, `Missing${p}Resist`) || 0);
}

function overcapUtility(buffer) {
  const pts = Math.max(0, buffer || 0);
  return Math.min(pts, 20) * 0.2 + Math.min(Math.max(pts - 20, 0), 10) * 0.075 + Math.max(pts - 30, 0) * 0.01;
}

function resistBuffer(raw, el, value, cap) {
  const p = POB_ELEMENT[el];
  const over = num(raw, `${p}ResistOverCap`);
  let uncapped = num(raw, `${p}ResistTotal`);
  if (uncapped === null && value !== null) uncapped = value + (over ?? 0);
  const options = [];
  if (over !== null) options.push(over);
  if (uncapped !== null && cap !== null) options.push(uncapped - cap);
  return options.length ? Math.max(0, ...options) : null;
}

function resistState(cur, cand, capCur, capCand, overCur, overCand) {
  if (cur === null || cand === null || capCur === null || capCand === null) return 'UNKNOWN';
  const was = cur >= capCur - AT_CAP_EPSILON;
  const now = cand >= capCand - AT_CAP_EPSILON;
  if (was && now) return overCur - overCand > AT_CAP_EPSILON ? 'OVER_CAP_REDUCED_BUT_STILL_CAPPED' : 'CAPPED_STAYS_CAPPED';
  if (was) return 'CAP_LOST';
  if (now) return 'CAP_REACHED';
  if (cand > cur + AT_CAP_EPSILON) return 'BELOW_CAP_IMPROVED';
  if (cand < cur - AT_CAP_EPSILON) return 'BELOW_CAP_WORSENED';
  return 'BELOW_CAP_UNCHANGED';
}

function analyzeResistance(rawCur, rawCand, el) {
  const p = POB_ELEMENT[el];
  const cur = num(rawCur, `${p}Resist`);
  const cand = num(rawCand, `${p}Resist`);
  const capCur = effectiveCap(rawCur, el);
  const capCand = effectiveCap(rawCand, el);
  const bufCur = resistBuffer(rawCur, el, cur, capCur);
  const bufCand = resistBuffer(rawCand, el, cand, capCand);
  const deficit = (v, c) => (v === null || c === null ? null : Math.max(0, c - v));
  const baseDef = deficit(cur, capCur);
  const candDef = deficit(cand, capCand);
  return {
    element: el,
    cur,
    cand,
    cap: capCand ?? capCur,
    candidateDeficit: candDef,
    deficitDelta: baseDef !== null && candDef !== null ? candDef - baseDef : null,
    flex: bufCur !== null && bufCand !== null ? overcapUtility(bufCand) - overcapUtility(bufCur) : 0,
    state: resistState(cur, cand, capCur, capCand, num(rawCur, `${p}ResistOverCap`) || 0, num(rawCand, `${p}ResistOverCap`) || 0),
  };
}

function analyzeResistances(rawCur, rawCand) {
  const elements = {};
  for (const el of ELEMENTS) elements[el] = analyzeResistance(rawCur, rawCand, el);
  const list = Object.values(elements);
  const has = (state) => list.filter((r) => r.state === state).map((r) => r.element);
  return {
    elements,
    lost: has('CAP_LOST'),
    reached: has('CAP_REACHED'),
    worsened: has('BELOW_CAP_WORSENED'),
    flex: list.reduce((s, r) => s + r.flex, 0),
  };
}

function attributeWarnings(rawCur, rawCand) {
  const out = [];
  for (const [field, metric] of [['Str', 'strength'], ['Dex', 'dexterity'], ['Int', 'intelligence']]) {
    const required = (raw) => num(raw, `${field}Req`) ?? num(raw, `Required${field}`) ?? num(raw, `Req${field}`);
    const missing = (raw) => {
      const direct = num(raw, `Missing${field}`);
      if (direct !== null) return direct;
      const have = num(raw, field);
      const req = required(raw);
      return have !== null && req !== null ? Math.max(0, req - have) : null;
    };
    const missCur = missing(rawCur);
    const missCand = missing(rawCand);
    if (missCand === null) continue;
    if (missCand > ATTR_EPS && (missCur === null || missCand > missCur + ATTR_EPS)) {
      const values = { cand: num(rawCand, field) ?? 0, cap: required(rawCand) ?? required(rawCur) ?? 0 };
      out.push({ code: 'ATTRIBUTE_REQUIREMENT_LOST', severity: 'critical', metric, values });
    }
  }
  return out;
}

const shortBy = (need, have) => (need === null || have === null ? 0 : Math.max(0, need - have));

// An item worn with the same shortage, or a worse one, shows that the numbers are off (a pasted character), not that the new item cannot be used.
function equipWarnings(item, rawCur, rawCand, equipped) {
  const failed = [];
  const level = num(item, 'level_req');
  const charLevel = num(rawCur, 'CharacterLevel');
  if (shortBy(level, charLevel) > shortBy(num(equipped, 'level_req'), charLevel)) failed.push({ metric: 'level', need: level, have: charLevel });
  for (const [metric, key, field] of [['strength', 'req_str', 'Str'], ['dexterity', 'req_dex', 'Dex'], ['intelligence', 'req_int', 'Int']]) {
    const need = num(item, key);
    const have = num(rawCand, field);
    if (shortBy(need, have) > shortBy(num(equipped, key), num(rawCur, field)) + ATTR_EPS) failed.push({ metric, need, have });
  }
  if (!failed.length) return [];
  const f = failed[0];
  return [{ code: 'EQUIP_REQUIREMENT_NOT_MET', severity: 'critical', metric: f.metric, values: { cand: f.have, cap: f.need }, explains: failed.map((x) => x.metric) }];
}

// An attribute the item itself lacks is its own warning, not "other items" too.
function wearWarnings(item, rawCur, rawCand, equipped) {
  const equip = equipWarnings(item, rawCur, rawCand, equipped);
  const explained = new Set(equip.flatMap((w) => w.explains));
  return [...attributeWarnings(rawCur, rawCand).filter((w) => !explained.has(w.metric)), ...equip.map(({ explains, ...w }) => w)];
}

// PoB's cost is for using the skill without a break and its regeneration leaves out leech and flasks:
// a few percent short is still playable (0 = enough, 1 = a little short, 2 = runs out).
function manaState(cost, regen) {
  if (cost <= regen + RESOURCE_EPS) return 0;
  return regen >= cost * MANA_COVERAGE - 1e-9 ? 1 : 2;
}

// Only what the item changes counts.
function manaWarning(rawCur, rawCand) {
  const cost = [num(rawCur, 'ManaPerSecondCost'), num(rawCand, 'ManaPerSecondCost')];
  const regen = [num(rawCur, 'ManaRegenRecovery'), num(rawCand, 'ManaRegenRecovery')];
  if ([...cost, ...regen].some((v) => v === null)) return null;
  const after = manaState(cost[1], regen[1]);
  if (after <= manaState(cost[0], regen[0])) return null;
  const [code, severity] = after === 2 ? ['RESOURCE_FAILURE', 'critical'] : ['RESOURCE_SHORT', 'high'];
  return { code, severity, metric: 'mana', values: { cand: cost[1], cap: regen[1] } };
}

// PoB keeps every skill on when Spirit runs out, so the numbers alone never show it. Only a shortage the item causes counts.
function spiritShortage(rawCur, rawCand) {
  const [before, after] = [num(rawCur, 'SpiritUnreserved'), num(rawCand, 'SpiritUnreserved')];
  if (before === null || after === null) return null;
  const quest = zero(rawCur, 'QuestSpiritMissing');
  if (before + quest < -SPIRIT_EPS || after + quest >= -SPIRIT_EPS) return null;
  return { missing: Math.ceil(-(after + quest) - SPIRIT_EPS), unverified: quest > 0 };
}

function buildWarnings(profile, resist, rawCur, rawCand, item, equipped) {
  const warnings = [];
  const off = profile.primary_offense;
  if (off.current !== null && off.current > SKILL_COLLAPSE && (off.candidate ?? 0) <= SKILL_COLLAPSE) {
    warnings.push({ code: 'MAIN_SKILL_INVALID', severity: 'critical', metric: 'primary_offense' });
  }
  for (const r of Object.values(resist.elements)) {
    const values = { cur: r.cur, cand: r.cand, cap: r.cap };
    if (r.state === 'CAP_LOST') warnings.push({ code: 'RES_CAP_LOST', severity: 'critical', metric: `${r.element}_res`, values });
    else if (r.state === 'BELOW_CAP_WORSENED') warnings.push({ code: 'RES_DEFICIT_WORSENED', severity: 'high', metric: `${r.element}_res`, values });
  }
  const hit = profile.worst_max_hit;
  if (hit.absolute_delta !== null && hit.absolute_delta < 0 && Math.abs(hit.percent_delta ?? 0) >= 0.5) {
    warnings.push({ code: 'MAX_HIT_DOWN', hidden: true });
  }
  const mana = manaWarning(rawCur, rawCand);
  if (mana) warnings.push(mana);
  const spirit = spiritShortage(rawCur, rawCand);
  if (spirit) {
    const [code, severity] = spirit.unverified ? ['SPIRIT_SHORTAGE_UNVERIFIED', 'high'] : ['SPIRIT_SHORTAGE', 'critical'];
    warnings.push({ code, severity, metric: 'spirit', values: { cand: spirit.missing } });
  }
  warnings.push(...wearWarnings(item, rawCur, rawCand, equipped));
  const floor = num(rawCur, 'RequiredEHP') ?? num(rawCand, 'RequiredEHP');
  const ehp = profile.ehp;
  if (floor !== null && ehp.current !== null && ehp.candidate !== null && ehp.candidate < floor - 0.5 && floor - 0.5 <= ehp.current) {
    warnings.push({ code: 'REQUIRED_DEFENCE_THRESHOLD', hidden: true });
  }
  return warnings;
}

function evaluateGuardrails(codes, resist, profile) {
  const applied = [];
  const add = (code, ceiling = GUARDRAILS[code].ceiling) => applied.push({ code, ceiling, notViable: GUARDRAILS[code].notViable });
  for (const code of ['BUILD_INVALID', 'MAIN_SKILL_INVALID', 'EQUIP_REQUIREMENT_NOT_MET', 'ATTRIBUTE_REQUIREMENT_LOST', 'RESOURCE_FAILURE']) {
    if (codes.has(code)) add(code);
  }
  if (codes.has('RES_CAP_LOST')) {
    const maxHitLost = codes.has('MAX_HIT_DOWN') || resist.lost.some((el) => (profile[`${el}_max_hit`]?.absolute_delta ?? 0) < -0.5);
    add('RES_CAP_LOST', maxHitLost ? CAP_LOSS_DOWNGRADE_CEILING : SIDEGRADE_CEILING);
  }
  if (codes.has('SPIRIT_SHORTAGE')) add('SPIRIT_SHORTAGE');
  if (codes.has('RES_DEFICIT_WORSENED')) {
    const material = resist.worsened.some((el) => ELEMENTAL.has(el) && (resist.elements[el].candidateDeficit ?? 0) >= RES_MATERIAL_DEFICIT_POINTS);
    add(material ? 'RES_DEFICIT_WORSENED_MATERIAL' : 'RES_DEFICIT_WORSENED');
  }
  if (codes.has('REQUIRED_DEFENCE_THRESHOLD')) add('REQUIRED_DEFENCE_THRESHOLD');
  return applied.sort((a, b) => a.ceiling - b.ceiling);
}

const applyCeilings = (score, guardrails) => round1(guardrails.reduce((s, g) => Math.min(s, g.ceiling), score));

const pctOf = (m) => (!m || m.missing || m.percent_delta === null ? 0 : m.percent_delta);

/** Movement speed is a multiplier (1.1 = +10%). */
function movementPct(m) {
  if (!m || m.current === null || m.candidate === null) return 0;
  if (m.current > 0 && m.current <= 8 && m.candidate > 0 && m.candidate <= 8) return (m.candidate - m.current) * 100;
  return pctOf(m);
}

function resCapPart(resist) {
  if (resist.lost.length) return -1;
  if (resist.worsened.length) {
    let worstDelta = 0;
    let worstAbs = 0;
    for (const el of resist.worsened) {
      worstDelta = Math.max(worstDelta, Math.abs(resist.elements[el].deficitDelta ?? 0));
      worstAbs = Math.max(worstAbs, Math.abs(resist.elements[el].candidateDeficit ?? 0));
    }
    return -0.35 - 0.45 * Math.min(1, worstDelta / 15 + Math.min(1, worstAbs / 75) * 0.45);
  }
  return resist.reached.length ? 0.85 : 0;
}

function scoreProfile(profile, resist) {
  const off = profile.primary_offense;
  const unit = (v, key) => clampUnit(v / SCALES[key]);
  const parts = [
    WEIGHTS.primary_offense * unit(off.kind === 'MEASURED' ? pctOf(off) : 0, 'primary_offense'),
    WEIGHTS.ehp * unit(pctOf(profile.ehp), 'ehp'),
    WEIGHTS.max_hit * unit(pctOf(profile.worst_max_hit), 'max_hit'),
    WEIGHTS.res_cap * resCapPart(resist),
    WEIGHTS.res_flex * unit(resist.flex, 'res_flex'),
    WEIGHTS.movement * unit(movementPct(profile.movement_speed), 'movement'),
    WEIGHTS.chaos_res * unit(profile.chaos_res.absolute_delta ?? 0, 'chaos_res'),
  ];
  const weighted = parts.reduce((s, v) => s + v, 0);
  return round1(SCORE.equivalent + round1(50 * clampUnit(weighted * 1.35)));
}

function isMaterial(m, sign, threshold, gate) {
  const pct = m.percent_delta;
  if (pct === null || pct === undefined) return !!(m.fromZero && gate && gate(m) && Math.sign(m.absolute_delta) === sign);
  if (sign * pct < threshold) return false;
  return !gate || gate(m);
}

function axis(metrics, threshold, gate) {
  const measured = metrics.filter((m) => m && !m.missing && m.current !== null && m.candidate !== null);
  return {
    measured: measured.length > 0,
    up: measured.some((m) => isMaterial(m, 1, threshold, gate)),
    down: measured.some((m) => isMaterial(m, -1, threshold, gate)),
  };
}

function recoveryMetric(rawCur, rawCand, key, poolKey, candidatePool) {
  const m = entry(num(rawCur, key), num(rawCand, key));
  let pool = num(rawCur, poolKey);
  if (candidatePool && (pool === null || pool <= MIN_LIFE_POOL)) pool = num(rawCand, poolKey);
  if (m.absolute_delta === null || pool === null || pool <= MIN_LIFE_POOL) return m;
  return { ...m, poolPct: (Math.abs(m.absolute_delta) * 100) / pool, fromZero: m.current === 0 && m.absolute_delta !== 0 };
}

function utilityAxis(profile, resist) {
  const move = profile.movement_speed;
  const moveMetric = move.missing ? move : { ...move, percent_delta: movementPct(move) };
  const utility = axis([moveMetric], IMPACT.movement);
  const states = Object.values(resist.elements);
  if (states.some((r) => r.state === 'UNKNOWN')) return utility;
  const big = (r) => Math.abs(r.deficitDelta ?? 0) >= RES_MATERIAL_DEFICIT_POINTS;
  for (const r of states) {
    if (r.state === 'CAP_REACHED' || (r.state === 'BELOW_CAP_IMPROVED' && big(r))) utility.up = true;
    if (r.state === 'CAP_LOST' || (r.state === 'BELOW_CAP_WORSENED' && big(r))) utility.down = true;
  }
  utility.measured = true;
  return utility;
}

function materialConflict(profile, resist, rawCur, rawCand) {
  const off = profile.primary_offense;
  const offense = off.kind === 'MEASURED' ? off : { ...off, percent_delta: 0 };
  const core = [axis([offense], IMPACT.offense), axis([profile.ehp, profile.worst_max_hit], IMPACT.defense)];
  const gate = (m) => m.poolPct !== undefined && m.poolPct >= IMPACT.recoveryPool;
  const recovery = axis(
    [recoveryMetric(rawCur, rawCand, 'LifeRegenRecovery', 'Life', false), recoveryMetric(rawCur, rawCand, 'EnergyShieldRegenRecovery', 'EnergyShield', true)],
    IMPACT.recovery,
    gate,
  );
  if (recovery.measured) core.push(recovery);
  const utility = utilityAxis(profile, resist);
  if (utility.measured) core.push(utility);
  return core.some((a) => a.up) && core.some((a) => a.down);
}

function bandOf(score) {
  if (score >= SCORE.useful) return 'MEANINGFUL_UPGRADE';
  if (score >= SCORE.minorUpgrade) return 'MINOR_UPGRADE';
  if (score > SCORE.minorDowngrade) return 'SIDEGRADE';
  if (score > SCORE.meaningfulDowngrade) return 'MINOR_DOWNGRADE';
  return 'MEANINGFUL_DOWNGRADE';
}

const DIRECTION_PCT = 1.0;
const AILMENTS = ['Poison', 'Ignite', 'Bleed'];
const pctChange = (before, after) => (before === null || after === null || Math.abs(before) <= OFFENSE_EPS ? null : (after / before - 1) * 100);
const dotRate = (raw) => num(raw, 'TotalDotDPS') ?? AILMENTS.reduce((s, a) => s + zero(raw, `${a}DPS`), 0);

// The scored number alone does not show which way the total damage went.
function ailmentDisagrees(primary, rawCur, rawCand) {
  if (primary.owner !== 'PLAYER') return false;
  if (!AILMENTS.some((a) => zero(rawCur, `${a}DPS`) > OFFENSE_EPS || zero(rawCand, `${a}DPS`) > OFFENSE_EPS)) return false;
  const hitPct = pctChange(zero(rawCur, 'TotalDPS'), zero(rawCand, 'TotalDPS'));
  const moved = (pct) => pct !== null && Math.abs(pct) >= DIRECTION_PCT;
  if (primary.perUse) {
    // Per-use (showAverage) skills score the hit rate, which leaves the ailment/DoT rate out.
    const totalPct = pctChange(zero(rawCur, 'TotalDPS') + dotRate(rawCur), zero(rawCand, 'TotalDPS') + dotRate(rawCand));
    if (moved(totalPct) && (!moved(hitPct) || hitPct > 0 !== totalPct > 0)) return true;
  }
  if (primary.ailment && !primary.noHit) {
    const share = (raw) => (zero(raw, 'CombinedDPS') > OFFENSE_EPS ? zero(raw, 'TotalDPS') / zero(raw, 'CombinedDPS') : 0);
    const ailmentPct = pctChange(num(rawCur, `${primary.ailment}DPS`), num(rawCand, `${primary.ailment}DPS`));
    const material = Math.max(share(rawCur), share(rawCand)) >= MATERIAL_HIT_SHARE;
    if (material && moved(hitPct) && moved(ailmentPct) && hitPct > 0 !== ailmentPct > 0) return true;
  }
  return false;
}

function isPartial(profile, primary, rawCur, rawCand) {
  if (primary.unresolved || primary.confidence === 'low' || profile.primary_offense.missing) return true;
  if (ailmentDisagrees(primary, rawCur, rawCand)) return true;
  if (profile.ehp.missing || profile.worst_max_hit.missing) return true;
  const totems = [num(rawCur, 'GroupTotemLimit'), num(rawCand, 'GroupTotemLimit')];
  return totems[0] !== null && totems[1] !== null && totems[0] !== totems[1];
}

function decideVerdict(rawScore, guardrails, partial, conflict) {
  const final = applyCeilings(rawScore, guardrails);
  if (guardrails.some((g) => g.notViable)) return { verdict: 'NOT_VIABLE', score: final };
  if (partial) return { verdict: 'UNCERTAIN', score: final };
  if (conflict && !guardrails.length) {
    // A real gain and a real loss only hold an upgrade back; a downgrade stays a downgrade.
    if (final >= SCORE.useful) {
      const capped = Math.min(final, MINOR_UPGRADE_CEILING);
      return { verdict: bandOf(capped), score: capped };
    }
    if (final > SCORE.minorDowngrade) return { verdict: 'SIDEGRADE', score: SCORE.equivalent };
  }
  return { verdict: bandOf(final), score: final };
}

/** 50 = same as equipped; guardrail-only warning codes stay internal. */
function judgeSlot({ buildInfo, baselineRaw, candidateRaw, item, equipped }) {
  const primary = resolvePrimaryMetric(buildInfo, baselineRaw);
  const profile = buildMetricProfile(baselineRaw, candidateRaw, primary.field);
  const resist = analyzeResistances(baselineRaw, candidateRaw);
  const warnings = buildWarnings(profile, resist, baselineRaw, candidateRaw, item, equipped);
  const guardrails = evaluateGuardrails(new Set(warnings.map((w) => w.code)), resist, profile);
  const rawScore = scoreProfile(profile, resist);
  const partial = isPartial(profile, primary, baselineRaw, candidateRaw);
  const conflict = materialConflict(profile, resist, baselineRaw, candidateRaw);
  const { verdict, score } = decideVerdict(rawScore, guardrails, partial, conflict);
  return {
    verdict,
    score,
    rawScore,
    primaryField: primary.field,
    offenseNoise: profile.primary_offense.kind === 'MEASURED_ZERO',
    conflict,
    warnings: warnings.filter((w) => !w.hidden),
    resists: Object.values(resist.elements).map((r) => ({ key: r.element, cur: r.cur, cand: r.cand, cap: r.cap, state: r.state })),
  };
}

module.exports = { judgeSlot, spiritShortage, wearWarnings, resolvePrimaryMetric, PUBLIC_VERDICT_ORDER };
