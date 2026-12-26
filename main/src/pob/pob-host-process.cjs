'use strict';
/** Child process hosting the LuaJIT engine (koffi + lua51.dll) over IPC. */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { withoutWarning } = require('../app/item-text.cjs');
const { LuaHost, PobError } = require('./lua-host.cjs');
const {
  detectCommonPobInstallation,
  detectPobIdentity,
  discoverPobInstallations,
  validatePobPath,
} = require('./pob-discovery.cjs');
const { ItemEvaluationCache, evaluateItem, normalizeMetrics } = require('./pob-evaluator.cjs');
const {
  handleTraderDetectSlot,
  handleTraderEvaluateResults,
  handleTraderGenerateQuery,
  handleTraderGetMeta,
  handleTraderListSlotMods,
  handleTraderParseUrl,
} = require('./pob-trader.cjs');

function normalizeContext(value) {
  const ctx = String(value || 'MAP').trim().toUpperCase();
  return ctx === 'BOSS' ? 'BOSS' : 'MAP';
}

const MAX_BUILD_FILE_BYTES = 32 * 1024 * 1024;
// Below it the sheet shows 0.
const MIN_DAMAGE = 0.5;

function fileRevisionToken(filePath) {
  const st = fs.statSync(filePath);
  if (st.size > MAX_BUILD_FILE_BYTES) throw new Error('build file too large');
  const buf = fs.readFileSync(filePath);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  return `${sha}:${Math.trunc(st.mtimeMs)}:${st.size}`;
}

function selectSets(host, { loadout, item_set, tree_set }) {
  if (loadout) host.dispatchBridge('set_active_loadout', { name: String(loadout) });
  if (item_set) host.dispatchBridge('set_active_item_set', { item_set_id: String(item_set) });
  if (tree_set) host.dispatchBridge('set_active_tree_set', { tree_set_id: String(tree_set) });
}

function ownSkillDealsNothing(info) {
  const { primary_dps, full_dps } = normalizeMetrics(info.metrics, info.build).offense;
  return (primary_dps ?? 0) < MIN_DAMAGE && (full_dps ?? 0) < MIN_DAMAGE;
}

class HostState {
  constructor() {
    this.host = null;
    this.pobPath = '';
    this.buildPath = '';
    this.buildRevision = '';
    this.context = 'MAP';
    this.itemSet = '';
    this.treeSet = '';
    this.loadout = '';
    this.skill = '';
    this.applied = null;
    this.damageSkills = null;
    this.lastLoadReloaded = false;
    this.lastBuildInfo = null;
    this.itemCache = new ItemEvaluationCache();
  }

  closeHost() {
    if (this.host) {
      try {
        if (this.host._booted) {
          this.host.dispatchBridge('shutdown', {});
        }
      } catch {
        /* ignore */
      }
      try {
        this.host.close();
      } catch {
        /* ignore */
      }
      this.host = null;
    }
    this.buildPath = '';
    this.buildRevision = '';
    this.lastBuildInfo = null;
    this.applied = null;
    this.damageSkills = null;
    this.itemCache.invalidate();
  }

  ensureHost(pobPath = '') {
    let candidate = String(pobPath || this.pobPath || '').trim();
    if (!candidate) {
      // Without a trust gate (tests, CLI); the app pins pob_path in PobWorker.request first.
      candidate = detectCommonPobInstallation();
      if (!candidate) {
        throw new PobError(
          'POB_PATH_INVALID',
          'Path of Building 2 installation folder was not found. Select it in settings.',
        );
      }
    }
    const resolved = path.resolve(candidate);
    if (this.host && this.pobPath === resolved) {
      return this.host;
    }
    this.closeHost();
    const host = new LuaHost(resolved);
    try {
      host.boot();
    } catch (err) {
      // A boot that fails (PoB never opened, bad folder) must not keep its Lua state alive.
      host.close();
      throw err;
    }
    this.host = host;
    this.pobPath = resolved;
    return host;
  }

  _collectPresets(host) {
    return {
      item_sets: host.dispatchBridge('list_item_sets', {}),
      tree_sets: host.dispatchBridge('list_tree_sets', {}),
      loadouts: host.dispatchBridge('list_loadouts', {}),
    };
  }

  _decorateBuild(raw) {
    const out = raw && typeof raw === 'object' ? { ...raw } : {};
    if (out.metrics && !out.normalized) {
      out.normalized = normalizeMetrics(out.metrics, out.build || out);
    }
    return out;
  }

  // Sets already in use are left alone: applying them again makes PoB2 create the groups of the items again.
  _loadSets(host, { file, sets }) {
    const loaded = host.dispatchBridge('load_build', file);
    if (!sets.loadout && !sets.item_set && !sets.tree_set) return loaded;
    if (loaded?.reloaded) selectSets(host, sets);
    return { ...host.dispatchBridge('get_build_info', {}), reloaded: !!loaded?.reloaded };
  }

  loadBuild({ pob_path = '', build_path = '', context = 'MAP', item_set = '', tree_set = '', loadout = '', skill = '' } = {}) {
    const rawBuild = String(build_path || '').trim();
    if (!rawBuild) {
      throw new PobError('NO_BUILD_LOADED', 'No PoB2 build file path was provided.');
    }
    const resolvedBuild = path.resolve(rawBuild);
    if (!fs.existsSync(resolvedBuild)) {
      throw new PobError('BUILD_NOT_FOUND', `Build XML file not found: ${resolvedBuild}`);
    }

    const normCtx = normalizeContext(context);
    const revToken = fileRevisionToken(resolvedBuild);
    const host = this.ensureHost(pob_path);
    const prevIdentity = `${this.buildPath}|${this.buildRevision}|${this.context}|${this.itemSet}|${this.treeSet}|${this.loadout}|${this.skill}`;
    const target = {
      file: { path: resolvedBuild, context: normCtx, revision: revToken },
      sets: { loadout, item_set, tree_set },
      setsKey: [item_set, tree_set, loadout].join('|'),
    };
    const last = this.applied;
    // Until this load ends well, nothing is known about what the engine holds.
    this.applied = null;
    // The chosen skill took the place of the build's own one, which another choice or set has to start from.
    const skillReplaced = last?.chosen && (last.context !== normCtx || last.skill !== skill);
    // PoB2 0.27 can fail, or lose the main skill of an item, when it goes from one set straight to another.
    if (!last || last.setsKey !== target.setsKey || skillReplaced) host.dispatchBridge('unload_build', {});

    let info = this._loadSets(host, target);
    const reloaded = !!info?.reloaded;
    const same = !reloaded && last?.context === normCtx && last.skill === skill;
    // A saved choice only counts while the build's own skill, as loaded, deals no damage.
    let chosen = '';
    if (skill && (same ? last.chosen : ownSkillDealsNothing(info))) {
      try {
        chosen = host.dispatchBridge('set_main_skill', { id: skill })?.id || '';
        if (chosen) info = host.dispatchBridge('get_build_info', {});
      } catch (err) {
        if (err?.code !== 'CALC_FAILED') throw err;
        chosen = '';
        host.dispatchBridge('unload_build', {});
        info = this._loadSets(host, target);
      }
    }
    // A skill marked for Full DPS that deals nothing would hide the chosen one's damage.
    if (chosen) info.build.full_dps_skills = [];
    this.applied = { setsKey: target.setsKey, context: normCtx, skill, chosen };

    const nextIdentity = `${resolvedBuild}|${revToken}|${normCtx}|${item_set || ''}|${tree_set || ''}|${loadout || ''}|${skill}`;
    if (prevIdentity !== nextIdentity || reloaded) {
      this.itemCache.invalidate();
    }

    this.buildPath = resolvedBuild;
    this.buildRevision = revToken;
    this.context = normCtx;
    this.itemSet = String(item_set || '');
    this.treeSet = String(tree_set || '');
    this.loadout = String(loadout || '');
    this.skill = skill;
    this.lastLoadReloaded = reloaded;

    const decorated = { ...this._decorateBuild(info), chosen_skill: chosen };
    this.lastBuildInfo = decorated;

    return {
      build: decorated,
      presets: this._collectPresets(host),
      context: this.context,
      reloaded,
    };
  }

  // One recalculation per skill, so the list is kept while the same build and sets are loaded.
  listDamageSkills() {
    const key = `${this.buildPath}|${this.buildRevision}|${this.context}|${this.itemSet}|${this.treeSet}|${this.loadout}`;
    if (this.damageSkills?.key === key) return this.damageSkills.list;
    const measured = this.host.dispatchBridge('measure_skills', {})?.skills;
    const list = (Array.isArray(measured) ? measured : [])
      .map(({ id, identity, metrics }) => ({
        id,
        name: identity.skill_name,
        dps: normalizeMetrics(metrics, { main_skill_identity: identity }).offense.primary_dps ?? 0,
      }))
      .filter((s) => s.dps >= MIN_DAMAGE)
      .sort((a, b) => b.dps - a.dps);
    this.damageSkills = { key, list };
    return list;
  }

  setPreset({ context, item_set, tree_set, loadout, skill } = {}) {
    if (!this.host || !this.buildPath) {
      throw new PobError('NO_BUILD_LOADED', 'Load a PoB2 build before changing presets.');
    }
    return this.loadBuild({
      pob_path: this.pobPath,
      build_path: this.buildPath,
      context: context !== undefined ? context : this.context,
      item_set: item_set !== undefined ? String(item_set) : this.itemSet,
      tree_set: tree_set !== undefined ? String(tree_set) : this.treeSet,
      loadout: loadout !== undefined ? String(loadout) : this.loadout,
      skill: skill !== undefined ? String(skill) : this.skill,
    });
  }
}

function withCleanItems(params) {
  const out = { ...params };
  for (const key of ['item_raw', 'baseline_item_raw']) if (out[key]) out[key] = withoutWarning(out[key]);
  return out;
}

const HANDLERS = {
  ping(state) {
    return {
      pong: true,
      runtime: 'node-koffi',
      node: process.versions.node,
      engine_running: !!state.host,
      pob_path: state.pobPath,
      build_path: state.buildPath,
    };
  },

  discover_pob(_state, params) {
    return discoverPobInstallations(String(params?.saved_path || '').trim());
  },

  validate_pob(_state, params) {
    const rawPath = String(params?.pob_path || '').trim();
    const res = validatePobPath(rawPath);
    if (!res.valid) {
      return { valid: false, code: res.code, message: res.message, details: res.details ?? null };
    }
    const ident = detectPobIdentity(res.path);
    return {
      valid: true,
      path: res.path,
      version: res.version || ident.version,
      layout: res.layout || ident.layout,
      status: ident.status,
    };
  },

  load_build(state, params) {
    return state.loadBuild({
      pob_path: params?.pob_path,
      build_path: params?.build_path,
      context: params?.context || state.context || 'MAP',
      item_set: params?.item_set || '',
      tree_set: params?.tree_set || '',
      loadout: params?.loadout || '',
      skill: String(params?.skill || ''),
    });
  },

  set_preset(state, params) {
    return state.setPreset({
      context: params?.context,
      item_set: params?.item_set,
      tree_set: params?.tree_set,
      loadout: params?.loadout,
      skill: params?.skill,
    });
  },

  damage_skills(state, params) {
    HANDLERS.load_build(state, params);
    return state.listDamageSkills();
  },

  evaluate_item(state, params) {
    const buildPath = String(params?.build_path || state.buildPath || '').trim();
    if (!buildPath) {
      throw new PobError('NO_BUILD_LOADED', 'No PoB2 build is configured or loaded.');
    }
    const pobPath = params?.pob_path || state.pobPath;
    const context = normalizeContext(params?.context || state.context || 'MAP');
    const itemSet = params?.item_set !== undefined && params?.item_set !== null ? String(params.item_set) : state.itemSet;
    const treeSet = params?.tree_set !== undefined && params?.tree_set !== null ? String(params.tree_set) : state.treeSet;
    const loadout = params?.loadout !== undefined && params?.loadout !== null ? String(params.loadout) : state.loadout;
    const skill = params?.skill !== undefined && params?.skill !== null ? String(params.skill) : state.skill;

    const loadRes = state.loadBuild({
      pob_path: pobPath,
      build_path: buildPath,
      context,
      item_set: itemSet,
      tree_set: treeSet,
      loadout,
      skill,
    });

    const buildMeta = {
      identityKey: `${state.buildPath}|${state.buildRevision}|${state.itemSet}|${state.treeSet}|${state.loadout}|${state.skill}`,
      buildPath: state.buildPath,
      context: state.context,
      itemSet: state.itemSet,
      treeSet: state.treeSet,
      loadout: state.loadout,
      reloaded: !!loadRes.reloaded,
      buildInfo: loadRes.build?.build || loadRes.build || {},
    };

    const result = evaluateItem(state.host, buildMeta, params, state.itemCache);
    attachPobLines(state.host, result, String(params?.item_raw || ''));
    return result;
  },

  trader_get_meta: (state, params) => handleTraderGetMeta(state, params),
  trader_detect_slot: (state, params) => handleTraderDetectSlot(state, params),
  trader_list_slot_mods: (state, params) => handleTraderListSlotMods(state, params),
  trader_generate_query: (state, params) => handleTraderGenerateQuery(state, params),
  trader_evaluate_results: (state, params) => handleTraderEvaluateResults(state, params),
  trader_parse_url: (state, params) => handleTraderParseUrl(state, params),

  shutdown(state) {
    state.closeHost();
    return { shutting_down: true };
  },
};

/** Optional: a failure here never fails the evaluation. */
function attachPobLines(host, result, itemRaw) {
  if (!itemRaw || !Array.isArray(result?.slots)) return;
  for (const entry of result.slots) {
    const pres = entry?.presentation;
    if (!pres || Array.isArray(pres.pob_lines) || pres.verdict === 'NOT_EVALUATED') continue;
    try {
      const reply = host.dispatchTrader('compare_lines', { slot_name: entry.pob_slot, item_raw: itemRaw });
      pres.pob_lines = Array.isArray(reply?.lines) ? reply.lines : [];
    } catch {
      // Left unset so the cached result retries next time instead of keeping an empty list.
      delete pres.pob_lines;
    }
  }
}

function toErrorPayload(err) {
  if (err instanceof PobError) return err.toPayload();
  if (err && typeof err === 'object' && err.code && err.message) {
    return { code: String(err.code), message: String(err.message), details: err.details ?? null };
  }
  return { code: 'HOST_ERROR', message: String(err?.message || err || 'Unknown PoB2 host error'), details: null };
}

function sendReply(payload) {
  if (process.parentPort) {
    process.parentPort.postMessage(payload);
  } else if (typeof process.send === 'function') {
    process.send(payload);
  }
}

const state = new HostState();
let queue = Promise.resolve();

async function handleRequest(req) {
  let reqId = null;
  try {
    if (!req || typeof req !== 'object') {
      throw new PobError('INVALID_INPUT', 'Request must be an object.');
    }
    reqId = req.id ?? null;
    const method = String(req.method || '').trim();
    const params = withCleanItems(req.params && typeof req.params === 'object' ? req.params : {});
    const handler = HANDLERS[method];
    if (!handler) {
      sendReply({ id: reqId, ok: false, error: { code: 'UNKNOWN_METHOD', message: `Unknown method: ${method}` } });
      return;
    }
    const result = await handler(state, params);
    sendReply({ id: reqId, ok: true, result });
    if (method === 'shutdown') {
      setTimeout(() => process.exit(0), 20);
    }
  } catch (err) {
    sendReply({ id: reqId, ok: false, error: toErrorPayload(err) });
  }
}

function enqueueMessage(req) {
  queue = queue.then(
    () => handleRequest(req),
    () => handleRequest(req),
  );
}

if (process.parentPort) {
  process.parentPort.on('message', (ev) => enqueueMessage(ev?.data));
} else {
  process.on('message', (msg) => enqueueMessage(msg));
}

process.on('SIGTERM', () => {
  state.closeHost();
  process.exit(0);
});
process.on('SIGINT', () => {
  state.closeHost();
  process.exit(0);
});

module.exports = { HostState };
