'use strict';
/** Runs trader_bridge.lua; without login the weighted query becomes a "count" of the 12 most helpful mods. */
const { PobError } = require('./lua-host.cjs');
const { spiritShortage, wearWarnings } = require('./pob-verdict.cjs');

const ANON_MAX_WEIGHT_FILTERS = 12;
const MIN_ABS_WEIGHT = 1e-4;
const MIN_MEAN_STAT_DIFF = 0.01;

function pickCountSort(filters) {
  const list = Array.isArray(filters) ? filters : [];
  let topId = '';
  for (const entry of list) {
    const fid = String(entry?.id || '');
    if (fid.startsWith('explicit.')) {
      topId = fid;
      break;
    }
  }
  if (!topId && list.length > 0) {
    topId = String(list[0]?.id || '');
  }
  return topId ? { [`stat.${topId}`]: 'desc' } : { price: 'asc' };
}

function normalizeAnonymousQuery(result, maxFilters = ANON_MAX_WEIGHT_FILTERS) {
  if (!result || typeof result !== 'object' || result.is_weapon) return result;
  const anonBody = result.anonymous_post_body;
  if (!anonBody || typeof anonBody !== 'object') return result;
  const anonQuery = anonBody.query;
  if (!anonQuery || typeof anonQuery !== 'object') return result;
  // Search for one unique: no mod is demanded, it may have none of the heaviest.
  if (anonQuery.name) return result;

  const existingStats = Array.isArray(anonQuery.stats) ? anonQuery.stats : [];
  let andFilters = [];
  let notFilters = [];
  let fallbackGroupFilters = [];
  for (const grp of existingStats) {
    if (!grp || typeof grp !== 'object') continue;
    const gType = grp.type;
    const gFilters = Array.isArray(grp.filters) ? grp.filters : [];
    if (gType === 'and' && gFilters.length) andFilters = gFilters;
    else if (gType === 'not' && gFilters.length) notFilters = gFilters;
    else if ((gType === 'weight' || gType === 'count') && !fallbackGroupFilters.length) fallbackGroupFilters = gFilters;
  }

  const modWeights = Array.isArray(result.mod_weights) ? result.mod_weights : [];
  const ranked = [];
  for (const entry of modWeights) {
    if (!entry || typeof entry !== 'object') continue;
    const mid = String(entry.id || '').trim();
    const weight = Math.abs(Number(entry.weight) || 0);
    const meanDiff = Number(entry.mean_stat_diff) || 0;
    if (mid && weight > MIN_ABS_WEIGHT && meanDiff > MIN_MEAN_STAT_DIFF) {
      ranked.push([Math.abs(meanDiff), weight, mid]);
    }
  }

  if (ranked.length) {
    ranked.sort((a, b) => (b[0] !== a[0] ? b[0] - a[0] : b[1] - a[1]));
  } else {
    for (const entry of fallbackGroupFilters) {
      if (!entry || typeof entry !== 'object') continue;
      const mid = String(entry.id || '').trim();
      const rawW = entry.value && typeof entry.value === 'object' ? entry.value.weight : undefined;
      const weight = typeof rawW === 'number' ? Math.abs(rawW) : 1.0;
      if (mid && weight > MIN_ABS_WEIGHT) {
        ranked.push([weight, weight, mid]);
      }
    }
    ranked.sort((a, b) => b[0] - a[0]);
  }

  const limit = Math.max(1, Math.min(maxFilters, maxFilters - andFilters.length - notFilters.length));
  const selectedIds = [];
  const seen = new Set();
  for (const [, , mid] of ranked) {
    if (selectedIds.length >= limit) break;
    if (!seen.has(mid)) {
      seen.add(mid);
      selectedIds.push(mid);
    }
  }

  if (!selectedIds.length) return result;

  const countFilters = selectedIds.map((id) => ({ id }));
  const isJewel = String(result.category_query || '').startsWith('jewel');
  const minMatch = Math.max(1, Math.min(isJewel ? 2 : 3, countFilters.length));

  const newStats = [{ type: 'count', value: { min: minMatch }, filters: countFilters }];
  if (andFilters.length) newStats.push({ type: 'and', filters: andFilters });
  if (notFilters.length) newStats.push({ type: 'not', filters: notFilters });

  anonQuery.stats = newStats;
  anonBody.sort = pickCountSort(countFilters);
  result.anon_filter_count = countFilters.length;

  const selectedSet = new Set(selectedIds);
  for (const entry of modWeights) {
    if (entry && typeof entry === 'object') {
      entry.included_in_anon = selectedSet.has(String(entry.id || '').trim());
    }
  }

  return result;
}

function ensureBuildFromParams(state, params = {}) {
  const buildPath = String(params.build_path || '').trim();
  if (!buildPath) {
    if (!state.host || !state.buildPath) {
      throw new PobError('NO_BUILD_LOADED', 'No PoB2 build is configured or loaded.');
    }
    return;
  }
  const pobPath = params.pob_path || state.pobPath;
  const context = String(params.context || state.context || 'MAP').trim().toUpperCase();
  const itemSet = params.item_set !== undefined && params.item_set !== null ? String(params.item_set) : state.itemSet;
  const treeSet = params.tree_set !== undefined && params.tree_set !== null ? String(params.tree_set) : state.treeSet;
  const loadout = params.loadout !== undefined && params.loadout !== null ? String(params.loadout) : state.loadout;
  const skill = params.skill !== undefined && params.skill !== null ? String(params.skill) : state.skill;
  state.loadBuild({
    pob_path: pobPath,
    build_path: buildPath,
    context,
    item_set: itemSet,
    tree_set: treeSet,
    loadout,
    skill,
  });
}

function dispatchTrader(state, method, params = {}) {
  if (!state.host || !state.buildPath) {
    throw new PobError('NO_BUILD_LOADED', 'Load a PoB2 build before using the Trade upgrade finder.');
  }
  // Drain any deferred restore transaction before reading or simulating.
  state.host.dispatchBridge('get_build_info');
  return state.host.dispatchTrader(method, params);
}

function handleTraderGetMeta(state, params) {
  ensureBuildFromParams(state, params);
  return dispatchTrader(state, 'get_meta', params);
}

function handleTraderDetectSlot(state, params) {
  ensureBuildFromParams(state, params);
  return dispatchTrader(state, 'detect_slot_for_item', params);
}

function handleTraderListSlotMods(state, params) {
  ensureBuildFromParams(state, params);
  return dispatchTrader(state, 'list_slot_mods', params);
}

function handleTraderGenerateQuery(state, params) {
  ensureBuildFromParams(state, params);
  return normalizeAnonymousQuery(dispatchTrader(state, 'generate_query', params));
}

function handleTraderEvaluateResults(state, params) {
  ensureBuildFromParams(state, params);
  const { metrics: current, equipped_requirements: equipped, ...result } = dispatchTrader(state, 'evaluate_results', params);
  const items = Array.isArray(result.items) ? result.items : [];
  return {
    ...result,
    items: items.map(({ metrics, requirements, ...item }) => ({
      ...item,
      spirit_short: spiritShortage(current, metrics),
      wear_warnings: wearWarnings(requirements, current, metrics, equipped),
    })),
  };
}

function handleTraderParseUrl(state, params) {
  ensureBuildFromParams(state, params);
  return dispatchTrader(state, 'parse_url', params);
}

module.exports = {
  normalizeAnonymousQuery,
  handleTraderGetMeta,
  handleTraderDetectSlot,
  handleTraderListSlotMods,
  handleTraderGenerateQuery,
  handleTraderEvaluateResults,
  handleTraderParseUrl,
};
