'use strict';
// The followed build is also the Upgrader build: PoB file link, stages rebuilt when the file changes, gem and tree sets for Caps / Alt+T.
const path = require('node:path');
const { buildFromPobXml } = require('./pob-follow.cjs');
const { treeSets } = require('./follow-model.cjs');

const norm = (p) => path.resolve(String(p || '')).toLowerCase();

// Only files the app wrote (its builds folder) or that the player added to the saved builds are read.
function pobPathAllowed(xmlPath, profiles, managedDir) {
  if (!xmlPath || !/\.xml$/i.test(xmlPath)) return false;
  const target = norm(xmlPath);
  if (managedDir && path.dirname(target) === norm(managedDir)) return true;
  return (profiles || []).some((p) => p && p.xmlPath && norm(p.xmlPath) === target);
}

const stageKey = (s) => String(s.title || '').trim().toLowerCase();

// The start levels typed and the stages skipped follow each stage into the build read again. The ids of most sources are
// positions, so a stage added or removed would hand the marks to its neighbour: a title that is unique on both sides goes
// first, then the id for stages nobody claimed (renamed, no title). Mobalytics has real ids.
function keepMarks(fresh, old, sourceKind) {
  const once = (list) => {
    const seen = new Map();
    for (const s of list) if (stageKey(s)) seen.set(stageKey(s), seen.has(stageKey(s)) ? null : s);
    return seen;
  };
  const [newByTitle, oldByTitle] = [once(fresh), once(old)];
  const byId = new Map(old.map((s) => [s.id, s]));
  const pairs = new Map();
  const taken = new Set();
  const claim = (s, was) => {
    if (!was || pairs.has(s) || taken.has(was)) return;
    pairs.set(s, was);
    taken.add(was);
  };
  const claimIds = () => fresh.forEach((s) => claim(s, byId.get(s.id)));
  if (sourceKind === 'mobalytics') claimIds();
  for (const s of fresh) if (newByTitle.get(stageKey(s)) === s) claim(s, oldByTitle.get(stageKey(s)));
  claimIds();
  return fresh.map((s) => {
    const was = pairs.get(s);
    return was ? { ...s, userLevel: was.userLevel ?? s.userLevel, skipped: was.skipped === true } : s;
  });
}

// Stages read again from the edited PoB file.
// Stages that came from the site (Mobalytics, Maxroll) stay: there the PoB file only feeds the Upgrader.
function refreshFromXml(old, xml, mtimeMs) {
  if (old.source.kind === 'mobalytics' || old.source.kind === 'maxroll') return { ...old, pob: { ...old.pob, mtimeMs } };
  const fresh = buildFromPobXml(xml, { id: old.id, name: old.name, sourceKind: old.source.kind, sourceUrl: old.source.url, importedAt: old.importedAt });
  const stages = keepMarks(fresh.stages, old.stages, old.source.kind);
  return { ...fresh, name: old.name || fresh.name, stages, pob: { ...old.pob, mtimeMs } };
}

// New followed build from a saved build.
function fromProfile(profile, xml, opts) {
  const build = buildFromPobXml(xml, { id: opts.id, name: profile.name, sourceKind: 'pob', importedAt: opts.importedAt });
  return { ...build, pob: { profileId: profile.id, xmlPath: profile.xmlPath, mtimeMs: opts.mtimeMs } };
}

// The saved file keeps the creator's order; the main window publishes the stages in the order they are played.
function inShownOrder(build, shown) {
  if (shown?.id !== build.id) return build;
  const at = new Map((shown.stages ?? []).map((s, i) => [s.id, i]));
  const kept = build.stages.filter((s) => !s.skipped);
  if (at.size !== kept.length || !kept.every((s) => at.has(s.id))) return build;
  return { ...build, stages: kept.sort((a, b) => at.get(a.id) - at.get(b.id)) };
}

// A stage added or removed in PoB2 a moment ago: the published index is of the old list, so its stage is found by name.
function shownStage(build, shown, at) {
  const key = shown?.id === build.id && shown.stages?.[at] ? stageKey(shown.stages[at]) : '';
  const kept = build.stages.filter((s) => !s.skipped);
  if (!key || (kept[at] && stageKey(kept[at]) === key)) return at;
  const found = kept.findIndex((s) => stageKey(s) === key);
  return found >= 0 ? found : at;
}

// Caps on a gem and Alt+T read the followed build in the shape of a PoB build: one gem set and one tree per stage.
function toBuildData(build, current, stageName, bases = []) {
  // Skipped stages (branches the player does not take) are left out; "current" counts only the others, as the Alt+B card gets them.
  const stages = build.stages.filter((s) => !s.skipped);
  const at = Number.isInteger(current) && current >= 0 ? Math.min(current, Math.max(0, stages.length - 1)) : 0;
  const skillSets = stages.map((s, i) => ({
    id: i + 1,
    title: s.title || stageName(i + 1),
    active: i === at,
    groups: s.groups.map((g) => ({
      label: g.label,
      enabled: g.enabled,
      slot: '',
      source: '',
      gems: g.gems.map((x) => ({ name: x.name, support: x.support, enabled: true, level: x.level, quality: 0, gemId: x.gameId })),
    })),
  }));
  const withTree = stages.map((s, i) => ({ s, i })).filter(({ s }) => s.tree);
  // The tree shown first is the one of the current stage, else the last one before it.
  const treeAt = withTree.reduce((best, t, k) => (t.i <= at ? k : best), 0);
  // The nearest stage with a tree, going back from what each one is compared with.
  const baseId = (i) => {
    if (bases.length !== stages.length) return undefined;
    let b = bases[i];
    for (let n = 0; n < stages.length && stages[b] && !stages[b].tree; n++) b = bases[b];
    return stages[b]?.tree && b !== i ? b + 1 : null;
  };
  const treeSpecs = withTree.map(({ s, i }, k) => ({
    id: i + 1,
    baseId: baseId(i),
    title: s.title || stageName(i + 1),
    active: k === treeAt,
    treeVersion: s.tree.version || '',
    classId: Number.isInteger(s.tree.classId) ? s.tree.classId : 0,
    ascendClassId: Number.isInteger(s.tree.ascendClassId) ? s.tree.ascendClassId : 0,
    nodes: s.tree.nodes,
    ...treeSets(s.tree),
  }));
  return {
    profileId: build.id,
    name: build.name,
    meta: { className: build.className, ascendClassName: build.ascendancy, level: 0, targetVersion: '' },
    skillSets,
    treeSpecs,
  };
}

Object.assign(exports, { pobPathAllowed, keepMarks, refreshFromXml, fromProfile, inShownOrder, shownStage, toBuildData });
