'use strict';
// Maxroll planner → followed build. Each profile ("Leveling", "Endgame") splits into its sub-steps (Act1, Act2...) when it has them.
const model = require('./follow-model.cjs');
const common = require('./import-common.cjs');
const { pairStages } = require('./pob-follow.cjs');
const { HOSTS } = require('./import-input.cjs');
const { fail } = require('./follow-errors.cjs');
const { fillRanges } = require('../pob/roll-ranges.cjs');

const PLANNER_API = 'https://planners.maxroll.gg/profiles/poe2/';
const RE_GUIDE_PROFILE = /data-poe2-profile=["']([A-Za-z0-9_-]{1,80})["']/;
// A guide page's own planner sits in its planner embeds (<div class="poe2-embed" data-poe2-id="planner">);
// item links in the text can carry another variant's profile and come first.
const RE_GUIDE_TAG = /<[a-z][^>]*\bdata-poe2-profile=["']([A-Za-z0-9_-]{1,80})["'][^>]*>/gi;
const RE_PLANNER_EMBED = /\bdata-poe2-id=["']planner["']/i;
// Maxroll slot names that slotOf does not read; the second weapon set is left out like in PoB.
const SLOT_NAMES = {
  BodyArmour: 'Body Armour',
  Helm: 'Helmet',
  Offhand: 'Offhand',
  Weapon2: null,
  Offhand2: null,
};
const PLACEHOLDER_ITEM_NAME = 'New Item';

const arr = (v) => (Array.isArray(v) ? v : []);
const minLevel = (o) =>
  Number.isInteger(o?.buildMetadata?.minLevel) && o.buildMetadata.minLevel > 0
    ? o.buildMetadata.minLevel
    : null;

function gemOf(g) {
  const known = common.gemById(g?.id);
  return {
    name: known?.name || common.humanizeGameId(g?.id),
    support: known ? known.support : /SupportGem/.test(String(g?.id)),
    level: Number.isInteger(g?.level) && g.level > 0 ? g.level : null,
    gameId: String(g?.id || ''),
  };
}

function groupsOf(step) {
  return arr(step?.skills)
    .map((s) => ({
      label: '',
      enabled: true,
      gems: arr(s?.gems)
        .filter((g) => g?.id)
        .map(gemOf),
    }))
    .filter((g) => g.gems.length);
}

const nodeId = (n) => (typeof n === 'number' ? n : Number(n?.id));

// History is either a flat node list or steps of { add: [...], remove: [...] } replayed in order.
// A point given as { id, set: 1 | 2 } only counts with that weapon set.
function treeOf(variant) {
  const nodes = new Map();
  const add = (n) => nodes.set(nodeId(n), n?.set === 1 || n?.set === 2 ? n.set : 0);
  for (const h of arr(variant?.history)) {
    if (h && typeof h === 'object' && (Array.isArray(h.add) || Array.isArray(h.remove))) {
      for (const n of arr(h.add)) add(n);
      for (const n of arr(h.remove)) nodes.delete(nodeId(n));
    } else add(h);
  }
  const ids = (want) => [...nodes].filter(([n, set]) => Number.isInteger(n) && n > 0 && (want == null || set === want)).map(([n]) => n);
  const list = ids(null);
  return list.length ? { version: '', nodes: list, ...model.treeSets({ set1: ids(1), set2: ids(2) }) } : null;
}

// "(65-74)% increased Spell Damage" + { spell_damage_+%: 70 } → "70% increased Spell Damage"; a range with no rolled value stays.
function fillRolled(lines, rolled) {
  const left = Object.values(rolled || {}).filter((v) => typeof v === 'number');
  return lines.map((line) =>
    fillRanges(line, (lo, hi) => {
      const [a, b] = [Number(lo), Number(hi)].sort((x, y) => x - y);
      const i = left.findIndex((v) => (v >= a && v <= b) || (Math.abs(v) >= a && Math.abs(v) <= b));
      if (i < 0) return null;
      const v = left.splice(i, 1)[0];
      // "reduced" stats are stored negative against a positive range; a range that allows negatives keeps the sign.
      return a < 0 ? v : Math.abs(v);
    }),
  );
}

function modTexts(group) {
  const out = [];
  for (const [modId, rolled] of Object.entries(group || {})) {
    const lines = common.modLinesById(modId);
    if (lines) out.push(...fillRolled(lines, rolled));
  }
  return out;
}

// Rares in the planner are often unnamed and their bases are internal ids; uniques come by game id.
function itemOf(it) {
  const unique = it?.unique ? common.uniqueById(it.unique) : null;
  const name = it?.name && it.name !== PLACEHOLDER_ITEM_NAME ? String(it.name) : unique?.name || '';
  const implicits = [...modTexts(it?.mods?.enchant), ...modTexts(it?.mods?.implicit)];
  const explicits = ['fractured', 'explicit', 'crafted'].flatMap((g) => modTexts(it?.mods?.[g]));
  return {
    name,
    base: unique?.base || '',
    rarity: String(it?.rarity || ''),
    mods: [...implicits, ...explicits],
    implicitCount: implicits.length,
  };
}

function itemsOf(variant, items) {
  const out = [];
  for (const [rawSlot, itemId] of Object.entries(variant?.items || {})) {
    const slotName = Object.hasOwn(SLOT_NAMES, rawSlot) ? SLOT_NAMES[rawSlot] : rawSlot;
    const slot = slotName ? model.slotOf(slotName) : null;
    const it = items && Object.hasOwn(items, itemId) ? items[itemId] : null;
    if (!slot || !it) continue;
    const item = itemOf(it);
    if (item.name || item.mods.length) out.push({ slot, ...item });
  }
  return out;
}

function profileNotes(profile) {
  const w = profile?.widgetNotes || {};
  return common.joinNotes([
    common.richText(w.skills),
    common.richText(w.passives),
    common.richText(w.equipment),
  ]);
}

function stagesOfProfile(profile, index, items) {
  const row = (v) => ({ ...v, title: String(v?.name || ''), level: minLevel(v) });
  const steps = arr(profile?.skills?.steps).map(row);
  const trees = arr(profile?.passives?.variants).map(row);
  const gear = arr(profile?.equipment?.variants).map(row);
  const pairs =
    steps.length || trees.length || gear.length ? pairStages(steps, trees, gear) : [{ title: '' }];
  const name = String(profile?.name || '');
  return pairs.map((p, i) => {
    // The profile's level starts its first sub-step; the others use the skill step level, then the equipment's
    // (a gear set shared with the stage before says nothing about this stage).
    const ownGear = pairs[i - 1]?.itemSet !== p.itemSet ? minLevel(p.itemSet) : null;
    const level = (i === 0 ? minLevel(profile) : null) ?? minLevel(p.skills) ?? ownGear;
    const sub = pairs.length > 1 ? p.title : '';
    return model.makeStage({
      id: `${index + 1}.${i + 1}`,
      title: sub && name ? `${name}: ${sub}` : name || sub,
      level,
      groups: groupsOf(p.skills),
      tree: treeOf(p.spec),
      items: itemsOf(p.itemSet, items),
      notes: i === 0 ? profileNotes(profile) : '',
    });
  });
}

// The planner keeps class and ascendancy in the game's ascendancy code ("Huntress1"); internal ids from PoB2's tree 1_0.
const ASCENDANCIES = {
  Witch1: 'Infernalist',
  Witch2: 'Blood Mage',
  Witch3: 'Lich',
  Witch3b: 'Abyssal Lich',
  Ranger1: 'Deadeye',
  Ranger3: 'Pathfinder',
  Duelist1: 'Master at Arms',
  Duelist2: 'Knight',
  Shadow1: 'Assassin',
  Shadow2: 'Infiltrator',
  Warrior1: 'Titan',
  Warrior2: 'Warbringer',
  Warrior3: 'Smith of Kitava',
  Sorceress1: 'Stormweaver',
  Sorceress2: 'Chronomancer',
  Sorceress3: 'Disciple of Varashta',
  Huntress1: 'Amazon',
  Huntress2: 'Spirit Walker',
  Huntress3: 'Ritualist',
  Mercenary1: 'Tactician',
  Mercenary2: 'Witchhunter',
  Mercenary3: 'Gemling Legionnaire',
  Monk1: 'Martial Artist',
  Monk2: 'Invoker',
  Monk3: 'Acolyte of Chayula',
  Druid1: 'Oracle',
  Druid2: 'Shaman',
};

function classOf(profile) {
  const m = /^([A-Za-z]+)\d*[a-z]?$/.exec(String(profile?.ascendancy || ''));
  return m ? m[1] : '';
}

function ascendancyOf(profile) {
  const code = String(profile?.ascendancy || '');
  return Object.hasOwn(ASCENDANCIES, code) ? ASCENDANCIES[code] : '';
}

// planner = the JSON from planners.maxroll.gg (its "data" is JSON text).
function buildFromMaxrollPlanner(planner, opts = {}) {
  let data = planner?.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      fail('invalid');
    }
  }
  const profiles = arr(data?.profiles);
  if (!profiles.length) fail('invalid');
  const stages = profiles.flatMap((p, i) => stagesOfProfile(p, i, data.items || {}));
  return model.makeBuild({
    id: opts.id,
    name: model.cleanTitle(planner?.name) || String(profiles[0]?.name || ''),
    className: classOf(profiles[0]),
    ascendancy: ascendancyOf(profiles[0]),
    sourceKind: 'maxroll',
    sourceUrl: opts.sourceUrl,
    importedAt: opts.importedAt,
    stages,
  });
}

function plannerIdFromGuide(html) {
  const text = String(html || '');
  for (const m of text.matchAll(RE_GUIDE_TAG)) if (RE_PLANNER_EMBED.test(m[0])) return m[1];
  return RE_GUIDE_PROFILE.exec(text)?.[1] || null;
}

// One guide page and one planner per import: when the player follows a build, and once at app start for the followed one.
async function importMaxroll(target, opts, deps) {
  let id = target.id;
  let sourceUrl = target.url;
  if (target.kind === 'maxroll-guide') {
    id = plannerIdFromGuide(
      await deps.fetchText(target.url, { hosts: [HOSTS.maxroll], accept: 'text/html' }),
    );
    if (!id) fail('not-found');
    sourceUrl = target.url;
  }
  const planner = await deps.fetchJson(PLANNER_API + encodeURIComponent(id), {
    hosts: [HOSTS.maxrollPlanner],
  });
  return buildFromMaxrollPlanner(planner, { ...opts, sourceUrl });
}

Object.assign(exports, { buildFromMaxrollPlanner, plannerIdFromGuide, importMaxroll });
