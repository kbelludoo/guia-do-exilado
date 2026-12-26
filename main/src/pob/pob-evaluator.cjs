'use strict';
/** Item evaluation over bridge.lua outputs (card rows, slot ranking); the verdict is in pob-verdict.cjs. */
const { PobError } = require('./lua-host.cjs');
const { PUBLIC_VERDICT_ORDER, judgeSlot, resolvePrimaryMetric } = require('./pob-verdict.cjs');

const DIRECTION_EPS = 1e-9;
const ELEMENT_TO_POB = {
  fire: 'Fire',
  cold: 'Cold',
  lightning: 'Lightning',
  chaos: 'Chaos',
};

const POB_TO_PRODUCT = {
  Helmet: 'HELMET',
  'Body Armour': 'BODY_ARMOUR',
  Gloves: 'GLOVES',
  Boots: 'BOOTS',
  Belt: 'BELT',
  Amulet: 'AMULET',
  'Ring 1': 'RING_1',
  'Ring 2': 'RING_2',
  'Ring 3': 'RING_3',
  'Weapon 1': 'WEAPON_1',
  'Weapon 2': 'WEAPON_2',
};
// PoB2 0.28 has a type for each kind of shield.
const OFFHAND_TYPES = new Set(['Shield', 'Targe', 'Tower Shield', 'Crest Shield', 'Buckler', 'Focus', 'Quiver']);

const STRUCTURAL_MARKERS = {
  en: {
    rarity: ['rarity'],
    item_class: ['item class'],
    requirements: ['requirements'],
    level: ['level'],
    armour: ['armour'],
    energy_shield: ['energy shield'],
    evasion: ['evasion rating', 'evasion'],
    quality: ['quality'],
    sockets: ['sockets'],
    item_level: ['item level'],
    status: ['unidentified', 'corrupted'],
  },
  'pt-BR': {
    rarity: ['raridade'],
    item_class: ['classe do item', 'classe de item'],
    requirements: ['requisitos'],
    level: ['nível'],
    armour: ['armadura'],
    energy_shield: ['escudo de energia'],
    evasion: ['evasão'],
    quality: ['qualidade'],
    sockets: ['encaixes'],
    item_level: ['nível do item'],
    status: ['não identificado', 'corrompido'],
  },
  fr: {
    rarity: ['rareté'],
    item_class: ["classe d'objet"],
    requirements: ['prérequis', 'exigences'],
    level: ['niveau'],
    armour: ['armure'],
    energy_shield: ["bouclier d'énergie"],
    evasion: ['évasion'],
    quality: ['qualité'],
    sockets: ['emplacements'],
    item_level: ["niveau d'objet"],
    status: ['non identifié', 'corrompu', 'corrompue'],
  },
  de: {
    rarity: ['seltenheit'],
    item_class: ['gegenstandsklasse'],
    requirements: ['anforderungen'],
    level: ['stufe'],
    armour: ['rüstung'],
    energy_shield: ['energieschild'],
    evasion: ['ausweichen'],
    quality: ['qualität'],
    sockets: ['fassungen'],
    item_level: ['gegenstandsstufe'],
    status: ['unidentifiziert', 'verderbt'],
  },
  es: {
    rarity: ['rareza'],
    item_class: ['clase de objeto'],
    requirements: ['requisitos'],
    level: ['nivel'],
    armour: ['armadura'],
    energy_shield: ['escudo de energía'],
    evasion: ['evasión'],
    quality: ['calidad'],
    sockets: ['engarces'],
    item_level: ['nivel de objeto'],
    status: ['sin identificar', 'corrupto'],
  },
  ru: {
    rarity: ['редкость'],
    item_class: ['класс предмета'],
    requirements: ['требования'],
    level: ['уровень'],
    armour: ['броня'],
    energy_shield: ['энергетический щит'],
    evasion: ['уклонение'],
    quality: ['качество'],
    sockets: ['гнёзда', 'гнезда'],
    item_level: ['уровень предмета'],
    status: ['неопознан', 'осквернён', 'осквернен'],
  },
  ja: {
    rarity: ['レアリティ'],
    item_class: ['アイテムクラス'],
    requirements: ['要求'],
    level: ['レベル'],
    armour: ['アーマー'],
    energy_shield: ['エネルギーシールド'],
    evasion: ['回避'],
    quality: ['クオリティ', '品質'],
    sockets: ['ソケット'],
    item_level: ['アイテムレベル'],
    status: ['未鑑定', 'コラプト'],
  },
  ko: {
    rarity: ['희귀도'],
    item_class: ['아이템 종류', '아이템 등급'],
    requirements: ['요구 사항', '요구사항'],
    level: ['레벨'],
    armour: ['방어도'],
    energy_shield: ['에너지 보호막'],
    evasion: ['회피'],
    quality: ['퀄리티'],
    sockets: ['홈'],
    item_level: ['아이템 레벨'],
    status: ['미확인', '타락'],
  },
};

function detectNonEnglishItem(rawText) {
  const text = String(rawText || '');
  const lower = text.toLowerCase();
  const hasHeaderShape = text.includes('--------') || /^[\p{L}\s]+:/mu.test(text);
  if (!hasHeaderShape || !text.trim()) return null;

  const scores = [];
  for (const [lang, cats] of Object.entries(STRUCTURAL_MARKERS)) {
    let score = 0;
    for (const terms of Object.values(cats)) {
      if (terms.some((t) => lower.includes(t))) score++;
    }
    scores.push({ lang, score });
  }
  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const second = scores[1] || { score: 0 };
  if (top && top.lang !== 'en' && top.score >= 2 && top.score - second.score >= 1) {
    return { language: top.lang, score: top.score };
  }
  return null;
}

function num(raw, field) {
  if (!raw || typeof raw !== 'object' || !(field in raw)) return null;
  const val = raw[field];
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function normalizeMetrics(raw, buildInfo = null) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let offensePrimary = buildInfo ? num(r, resolvePrimaryMetric(buildInfo, r).field) : null;
  if (offensePrimary === null) offensePrimary = num(r, 'CombinedDPS');
  // FullDPS and AverageDamage are not safe generic fallbacks.
  if (offensePrimary === null) offensePrimary = num(r, 'TotalDPS');

  return {
    offense: {
      primary_dps: offensePrimary,
      combined_dps: num(r, 'CombinedDPS'),
      full_dps: num(r, 'FullDPS'),
      total_dps: num(r, 'TotalDPS'),
      total_dot: num(r, 'TotalDot'),
      full_dot_dps: num(r, 'FullDotDPS'),
      speed: num(r, 'Speed'),
      hit_speed: num(r, 'HitSpeed'),
      crit_chance: num(r, 'CritChance'),
    },
    defense: {
      ehp: num(r, 'TotalEHP'),
      life: num(r, 'Life'),
      energy_shield: num(r, 'EnergyShield'),
      armour: num(r, 'Armour'),
      evasion: num(r, 'Evasion'),
      physical_max_hit: num(r, 'PhysicalMaximumHitTaken'),
      fire_max_hit: num(r, 'FireMaximumHitTaken'),
      cold_max_hit: num(r, 'ColdMaximumHitTaken'),
      lightning_max_hit: num(r, 'LightningMaximumHitTaken'),
      chaos_max_hit: num(r, 'ChaosMaximumHitTaken'),
      resists: {
        fire: num(r, 'FireResist'),
        cold: num(r, 'ColdResist'),
        lightning: num(r, 'LightningResist'),
        chaos: num(r, 'ChaosResist'),
      },
      resist_overcap: {
        fire: num(r, 'FireResistOverCap'),
        cold: num(r, 'ColdResistOverCap'),
        lightning: num(r, 'LightningResistOverCap'),
        chaos: num(r, 'ChaosResistOverCap'),
      },
      resist_cap: {
        fire: num(r, 'FireResistMax'),
        cold: num(r, 'ColdResistMax'),
        lightning: num(r, 'LightningResistMax'),
        chaos: num(r, 'ChaosResistMax'),
      },
    },
    resources: {
      mana: num(r, 'Mana'),
      mana_unreserved: num(r, 'ManaUnreserved'),
      spirit_unreserved: num(r, 'SpiritUnreserved'),
      movement_speed_mod: num(r, 'MovementSpeedMod'),
      mana_per_second_cost: num(r, 'ManaPerSecondCost'),
      mana_regen: num(r, 'ManaRegenRecovery'),
    },
  };
}

function isJewelSocketSlot(pobSlot) {
  return typeof pobSlot === 'string' && pobSlot.startsWith('Jewel ') && /^\d+$/.test(pobSlot.slice(6));
}

function mapProductSlot(pobSlot, itemType) {
  if (isJewelSocketSlot(pobSlot)) return pobSlot;
  if (pobSlot === 'Weapon 2' && OFFHAND_TYPES.has(itemType)) return 'OFFHAND_1';
  return POB_TO_PRODUCT[pobSlot] || pobSlot;
}

function worstMaxHit(raw) {
  const vals = [
    num(raw, 'PhysicalMaximumHitTaken'),
    num(raw, 'FireMaximumHitTaken'),
    num(raw, 'ColdMaximumHitTaken'),
    num(raw, 'LightningMaximumHitTaken'),
    num(raw, 'ChaosMaximumHitTaken'),
  ].filter((v) => v !== null && v > 0);
  return vals.length ? Math.min(...vals) : null;
}

function makeDeltaRow({ key, label, cur, cand, isPercentPoint = false, capState = null, lowerIsBetter = false }) {
  if (cur === null || cand === null) return null;
  const absDelta = cand - cur;
  let direction = 'neutral';
  if (Math.abs(absDelta) >= DIRECTION_EPS) direction = absDelta > 0 !== lowerIsBetter ? 'positive' : 'negative';
  return {
    key,
    label,
    absolute_delta: absDelta,
    percent_delta: !isPercentPoint && Math.abs(cur) > DIRECTION_EPS ? (absDelta / Math.abs(cur)) * 100 : null,
    cur,
    cand,
    direction,
    cap_state: capState,
  };
}

/** English fallbacks; the UI shows its own labels. */
const VERDICT_LABELS = {
  MEANINGFUL_UPGRADE: 'Meaningful upgrade',
  MINOR_UPGRADE: 'Minor upgrade',
  SIDEGRADE: 'Sidegrade',
  UNCERTAIN: 'Uncertain',
  MINOR_DOWNGRADE: 'Minor downgrade',
  MEANINGFUL_DOWNGRADE: 'Meaningful downgrade',
  NOT_VIABLE: 'Not viable',
};

function compareRankKeys(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// Rows always listed when PoB reports them, then the ones shown only when they move by a visible amount.
const CORE_ROWS = [
  ['life', 'Life', 'Life', false],
  ['energy_shield', 'Energy Shield', 'EnergyShield', false],
  ['spirit', 'Unreserved Spirit', 'SpiritUnreserved', false],
  ['mana', 'Mana', 'Mana', false],
  ['armour', 'Armour', 'Armour', false],
  ['evasion', 'Evasion', 'Evasion', false],
];
const DETAIL_ROWS = [
  // PoB keeps movement speed as a multiplier (1.1 = +10%): unscaled, boots with +10% never reached the 0.5 threshold.
  { key: 'movement_speed', label: 'Move Speed', field: 'MovementSpeedMod', isPct: true, scale: 100, minAbs: 0.5 },
  { key: 'speed', label: 'Speed', field: 'Speed', minPct: 0.5 },
  { key: 'crit_chance', label: 'Crit Chance', field: 'CritChance', isPct: true, minAbs: 0.1 },
  // PoB keeps the crit bonus as a multiplier (2.5 = 250%).
  { key: 'crit_multi', label: 'Crit Bonus', field: 'CritMultiplier', isPct: true, scale: 100, minAbs: 1 },
  { key: 'block', label: 'Block Chance', field: 'BlockChance', isPct: true, minAbs: 0.5 },
  { key: 'mana_cost', label: 'Mana Cost', field: 'ManaCost', minPct: 0.5, lowerIsBetter: true },
];

function headlineRows(baselineRaw, candidateRaw, primaryField) {
  const rows = [];
  const curDps = num(baselineRaw, primaryField);
  const dpsRow = makeDeltaRow({ key: 'primary_offense', label: 'Damage (DPS)', cur: curDps, cand: num(candidateRaw, primaryField) ?? (curDps ? 0 : null) });
  if (dpsRow && (Math.abs(dpsRow.absolute_delta) > DIRECTION_EPS || curDps)) rows.push(dpsRow);
  const curEhp = num(baselineRaw, 'TotalEHP');
  const ehpRow = makeDeltaRow({ key: 'ehp', label: 'Effective HP', cur: curEhp, cand: num(candidateRaw, 'TotalEHP') });
  if (ehpRow && (Math.abs(ehpRow.absolute_delta) > DIRECTION_EPS || curEhp)) rows.push(ehpRow);
  const maxHitRow = makeDeltaRow({ key: 'worst_max_hit', label: 'Max Hit', cur: worstMaxHit(baselineRaw), cand: worstMaxHit(candidateRaw) });
  if (maxHitRow && Math.abs(maxHitRow.absolute_delta) >= 1) rows.push(maxHitRow);
  return { rows, dpsRow, ehpRow };
}

function statRows(baselineRaw, candidateRaw) {
  const rows = [];
  for (const [key, label, field, isPct] of CORE_ROWS) {
    const r = makeDeltaRow({ key, label, cur: num(baselineRaw, field), cand: num(candidateRaw, field), isPercentPoint: isPct });
    if (r && Math.abs(r.absolute_delta) >= (isPct ? 0.5 : 1)) rows.push(r);
  }
  for (const spec of DETAIL_ROWS) {
    const scaled = (v) => (v === null ? null : v * (spec.scale ?? 1));
    const r = makeDeltaRow({
      key: spec.key,
      label: spec.label,
      cur: scaled(num(baselineRaw, spec.field)),
      cand: scaled(num(candidateRaw, spec.field)),
      isPercentPoint: !!spec.isPct,
      lowerIsBetter: !!spec.lowerIsBetter,
    });
    if (!r) continue;
    const visible = spec.isPct ? Math.abs(r.absolute_delta) >= spec.minAbs : r.percent_delta !== null && Math.abs(r.percent_delta) >= spec.minPct;
    if (visible) rows.push(r);
  }
  return rows;
}

function resistRows(resists) {
  const rows = [];
  for (const r of resists) {
    const row = makeDeltaRow({ key: `${r.key}_res`, label: `${ELEMENT_TO_POB[r.key]} Res`, cur: r.cur, cand: r.cand, isPercentPoint: true, capState: r.state });
    if (row && (Math.abs(row.absolute_delta) >= 0.5 || r.state === 'CAP_LOST' || r.state === 'CAP_REACHED')) rows.push(row);
  }
  return rows;
}

// A slot that breaks resistances, mana, Spirit or the main skill is never the recommended one.
function guardrailPenalty(warnings) {
  const codes = new Set(warnings.map((w) => w.code));
  let penalty = 0;
  if (codes.has('EQUIP_REQUIREMENT_NOT_MET') || codes.has('ATTRIBUTE_REQUIREMENT_LOST')) penalty += 2000;
  if (codes.has('RES_CAP_LOST')) penalty += 1000;
  if (codes.has('RESOURCE_FAILURE')) penalty += 500;
  if (codes.has('SPIRIT_SHORTAGE')) penalty += 500;
  if (codes.has('MAIN_SKILL_INVALID') || codes.has('BUILD_INVALID')) penalty += 2000;
  if (codes.has('RES_DEFICIT_WORSENED')) penalty += 200;
  return penalty;
}

function evaluateSlotEntry({ parsedItem, pobSlot, productSlot, displayLabel, baselineRaw, candidateRaw, slotItem, buildInfo }) {
  const judged = judgeSlot({ buildInfo, baselineRaw, candidateRaw, item: parsedItem, equipped: slotItem });
  const head = headlineRows(baselineRaw, candidateRaw, judged.primaryField);
  const resists = judged.resists.filter((r) => r.cur !== null && r.cand !== null);
  const equippedTitle = slotItem?.title || slotItem?.name || '';
  const presentation = {
    item_name: parsedItem?.name && parsedItem.name !== '?' ? parsedItem.name : parsedItem?.base_name || 'Item',
    base_type: parsedItem?.base_name || '',
    rarity: parsedItem?.rarity || 'RARE',
    baseline_line: equippedTitle || 'Empty slot',
    compared_against: { name: equippedTitle, base_type: slotItem?.base_name || '', slot: pobSlot },
    rows: [...head.rows, ...statRows(baselineRaw, candidateRaw), ...resistRows(resists)],
    resists: resists.map(({ key, cur, cand, cap }) => ({ key, cur, cand, cap })),
    warnings: judged.warnings,
    verdict: judged.verdict,
    verdict_label: VERDICT_LABELS[judged.verdict] || judged.verdict,
    score: judged.score,
  };
  return {
    pob_slot: pobSlot,
    product_slot: productSlot,
    label: displayLabel,
    is_recommended: false,
    presentation,
    _rankKey: [
      guardrailPenalty(judged.warnings),
      PUBLIC_VERDICT_ORDER[judged.verdict] ?? 99,
      -judged.score,
      -((head.dpsRow?.absolute_delta ?? 0) + (head.ehpRow?.absolute_delta ?? 0) * 0.001),
    ],
  };
}

class ItemEvaluationCache {
  constructor() {
    this._map = new Map();
  }

  invalidate() {
    this._map.clear();
  }

  get(key) {
    return this._map.get(key) ?? null;
  }

  set(key, val) {
    if (this._map.size >= 64) {
      this._map.delete(this._map.keys().next().value);
    }
    this._map.set(key, val);
  }
}

function parseItem(host, itemRaw) {
  try {
    return host.dispatchBridge('parse_item', { item_raw: itemRaw });
  } catch (err) {
    const langHit = detectNonEnglishItem(itemRaw);
    if (langHit) {
      throw new PobError(
        'UNSUPPORTED_GAME_LANGUAGE',
        'Copied item is not in English. Switch the game client language or enable automatic item translation.',
        { language: langHit.language, originalError: err?.message || String(err) },
      );
    }
    // Not an item at all: "copy it again", instead of "this kind of item is not covered".
    if (!/^\s*(?:Item Class|Rarity):/m.test(itemRaw)) throw new PobError('ITEM_PARSE_FAILED', 'The text is not an item.');
    throw err;
  }
}

function compatibleSlotsFor(host, parsed, itemRaw) {
  let slots = Array.isArray(parsed?.compatible_slots) ? parsed.compatible_slots.slice() : [];
  if (!slots.length) {
    const resolved = host.dispatchBridge('resolve_compatible_slots', { item_raw: itemRaw });
    slots = Array.isArray(resolved?.compatible_slots) ? resolved.compatible_slots.slice() : [];
  }
  if (slots.length) return slots;
  const langHit = detectNonEnglishItem(itemRaw);
  if (langHit) {
    throw new PobError('UNSUPPORTED_GAME_LANGUAGE', 'Copied item is not in English.', { language: langHit.language });
  }
  throw new PobError(
    'ITEM_UNSUPPORTED',
    `No compatible PoB2 equipment or jewel slot found for '${parsed?.display_name || parsed?.category || 'item'}'.`,
    { category: parsed?.category || '', item: parsed?.item || null },
  );
}

function notEvaluatedEntry({ itemSummary, pobSlot, productSlot, label, slotItem }) {
  return {
    pob_slot: pobSlot,
    product_slot: productSlot,
    label,
    is_recommended: false,
    presentation: {
      item_name: itemSummary.name && itemSummary.name !== '?' ? itemSummary.name : itemSummary.base_name || 'Item',
      base_type: itemSummary.base_name || '',
      rarity: itemSummary.rarity || 'RARE',
      baseline_line: slotItem?.title || '',
      rows: [],
      warnings: [],
      verdict: 'NOT_EVALUATED',
      verdict_label: "Couldn't evaluate",
    },
    _rankKey: [Infinity],
  };
}

// Not FullDPS: PoB already takes the lost skill out of it and keeps the other ones.
const OFFENSE_FIELDS = ['CombinedDPS', 'TotalDPS', 'TotalDotDPS', 'AverageDamage'];

// The main skill came with an item that goes out (the one replaced, or the off hand that a two-hander pushes out): PoB measures another skill then, so the damage is lost, not changed.
function candidateMetrics(rawEntry, baselineSkill) {
  const metrics = rawEntry.candidate.metrics || {};
  const lost = rawEntry.candidate.primary_skill_changed && baselineSkill?.source?.startsWith('Item:');
  return lost ? { ...metrics, ...Object.fromEntries(OFFENSE_FIELDS.flatMap((f) => [[f, 0], [`Minion.${f}`, 0]])) } : metrics;
}

function slotEntries(evalRes, itemSummary, itemType, buildMeta) {
  const baselineRaw = evalRes?.baseline?.metrics || {};
  const jewelSockets = [];
  return (evalRes?.slots || []).map((rawEntry) => {
    const pobSlot = String(rawEntry.slot || '');
    let label = pobSlot;
    if (isJewelSocketSlot(pobSlot)) {
      if (!jewelSockets.includes(pobSlot)) jewelSockets.push(pobSlot);
      label = `Socket ${jewelSockets.indexOf(pobSlot) + 1}`;
    }
    const productSlot = mapProductSlot(pobSlot, itemType);
    if (rawEntry.error || !rawEntry.candidate) {
      return notEvaluatedEntry({ itemSummary, pobSlot, productSlot, label, slotItem: rawEntry.slot_item });
    }
    return evaluateSlotEntry({
      parsedItem: itemSummary,
      pobSlot,
      productSlot,
      displayLabel: label,
      baselineRaw,
      candidateRaw: candidateMetrics(rawEntry, evalRes.baseline?.primary_skill),
      slotItem: rawEntry.slot_item || {},
      buildInfo: buildMeta.buildInfo || {},
    });
  });
}

function rankSlots(slots) {
  let bestIdx = 0;
  for (let i = 1; i < slots.length; i++) {
    if (compareRankKeys(slots[i]._rankKey, slots[bestIdx]._rankKey) < 0) bestIdx = i;
  }
  const clean = slots.map(({ _rankKey, ...rest }, i) => ({ ...rest, is_recommended: i === bestIdx }));
  return { slots: clean, recommended: clean[bestIdx] };
}

// PoB rebuilds weapon-granted skills when a weapon of another kind goes in (a bow in a dagger build) and the build
// does not come back the same, so the bridge refuses the result; the player gets a message for that case.
function evaluateSlots(host, slots, itemRaw, context, itemSummary) {
  try {
    return host.dispatchBridge('evaluate_item_slots', { slots, item_raw: itemRaw, context });
  } catch (err) {
    if (err?.code === 'RESTORE_FAILED' && itemSummary.weapon) {
      throw new PobError('WEAPON_SWAP_UNSUPPORTED', 'This weapon cannot be compared against the build weapons.', err.details ?? null);
    }
    throw err;
  }
}

function evaluateItem(host, buildMeta, params = {}, cache = null) {
  const started = Date.now();
  const itemRaw = String(params.item_raw || '');
  if (!itemRaw.trim()) {
    throw new PobError('ITEM_PARSE_FAILED', 'No item text provided for comparison.');
  }
  const context = params.context || buildMeta.context || 'MAP';
  const cacheKey = cache ? `${buildMeta.identityKey}|${params.context || buildMeta.context}|${itemRaw}` : '';
  if (cache && cacheKey) {
    const hit = cache.get(cacheKey);
    if (hit) return hit;
  }

  const tParse0 = Date.now();
  const parsed = parseItem(host, itemRaw);
  const parseMs = Date.now() - tParse0;
  const compatibleSlots = compatibleSlotsFor(host, parsed, itemRaw);
  const itemSummary = parsed?.item || {};
  const evalRes = evaluateSlots(host, compatibleSlots, itemRaw, context, itemSummary);
  const itemType = String(itemSummary.type || parsed?.category || '');
  const { slots, recommended } = rankSlots(slotEntries(evalRes, itemSummary, itemType, buildMeta));

  const output = {
    presentation: recommended?.presentation || {},
    recommended_slot: recommended?.pob_slot || '',
    slots,
    timings: { total_ms: Date.now() - started, parse_ms: parseMs },
    build: {
      path: buildMeta.buildPath || '',
      context,
      item_set: buildMeta.itemSet || '',
      tree_set: buildMeta.treeSet || '',
      reloaded: !!buildMeta.reloaded,
    },
  };
  if (cache && cacheKey) cache.set(cacheKey, output);
  return output;
}

module.exports = {
  normalizeMetrics,
  evaluateItem,
  ItemEvaluationCache,
};
