// Profile × waystone, without Angular: the stash search and the Ctrl+Alt+C card share these rules (tests: npm run test:map-regex).
import type { ParsedItem } from '../../parser/item-parser';
import { type MapInfo, type MapModDef, type MapModHit, parseMap } from '../../parser/map-parser';
import { MAP_PROP_MODS } from './map-mods-pt';
import { MAP_PROPS, type MapLang, type MapSearch, atLeastNum, buildMapSearch, effectiveMin } from './map-regex';

export type MapMark = '' | 'want' | 'avoid';

// Ratings 2 to 4 of older versions all mean "avoid"; a new mark stores the top one.
export const AVOID_RANK = 4;
export const WANT_STARS = 3;

export interface MapSearchPrefs {
  all: boolean;
  round: boolean;
}

export const DEFAULT_SEARCH_PREFS: MapSearchPrefs = { all: false, round: false };

export interface MapProfile {
  rank(id: string): number;
  hidden(id: string): boolean;
  interest(id: string): number;
  mins: Record<string, number>;
  label(id: string): string;
}

// unid: its mods cannot be read yet; hid: the only danger is behind the eye.
export type MapVerdictKind = 'good' | 'low' | 'mid' | 'high' | 'miss' | 'unid' | 'hid';

export interface MissingWant {
  id: string;
  label: string;
  interest: number;
  // Property that is on the waystone but below the minimum.
  value: string;
}

export interface MapVerdict {
  key: MapModHit[];
  wanted: MapModHit[];
  rest: MapModHit[];
  missing: MissingWant[];
  // Mods to avoid that the eye keeps off the card.
  hiddenAvoid: number;
  kind: MapVerdictKind;
}

export interface StatTile {
  term: string;
  value: string;
  ok?: boolean;
}

// Rating 1 = easy, no danger.
const DANGER_RANK = 2;
// Risk by how many mods to avoid the waystone has; more than three stay at the last one.
const RISK_BY_COUNT: MapVerdictKind[] = ['low', 'mid', 'high'];
const UNKNOWN_ID = '000';
const MAX_TILES = 4;
const LEGACY_PROPS = new Set(MAP_PROP_MODS.filter((p) => p.legacy).map((p) => p.key));

// The current client writes "Pack Size"; older and Portuguese copies give "Monster Pack Size".
function propKey(label: string): string | undefined {
  const l = label === 'Pack Size' ? 'Monster Pack Size' : label;
  return MAP_PROPS.find((p) => p.label === l)?.key;
}

function propValue(value: string): number {
  return parseInt(value.replace(/[^\d-]/g, ''), 10) || 0;
}

// The avoid and want profiles are chosen apart, so one mod can be in both: avoiding it wins.
export function markOf(p: Pick<MapProfile, 'rank' | 'interest'>, id: string): MapMark {
  if (p.rank(id) >= DANGER_RANK) return 'avoid';
  return p.interest(id) > 0 ? 'want' : '';
}

// Unknown and old mods only matter on the Waystone card.
export function inSearch(m: MapModDef): boolean {
  return m.id !== UNKNOWN_ID && !m.legacy;
}

export function searchFor(defs: MapModDef[], p: MapProfile, o: MapSearchPrefs, tokens: Map<string, string>, lang: MapLang): MapSearch {
  const mods = defs.filter(inSearch);
  const avoid = mods
    .filter((m) => markOf(p, m.id) === 'avoid')
    .sort((a, b) => p.rank(b.id) - p.rank(a.id))
    .map((m) => m.id);
  const want = mods
    .filter((m) => markOf(p, m.id) === 'want')
    .sort((a, b) => p.interest(b.id) - p.interest(a.id))
    .map((m) => m.id);
  // Starred properties become "value >= minimum" (any positive value without one).
  const withProps = new Map(tokens);
  for (const pm of MAP_PROP_MODS) {
    const prop = MAP_PROPS.find((x) => x.key === pm.key);
    if (prop) withProps.set(pm.id, (lang === 'pt' ? prop.ptPrefix : prop.prefix) + atLeastNum(Math.max(1, p.mins[pm.key] ?? 0), !!o.round) + '%');
  }
  return buildMapSearch({ avoid, want, findMode: o.all ? 'all' : 'any', mins: {}, useAvoid: true, useFind: true }, withProps);
}

export function rateMap(item: ParsedItem, defs: MapModDef[], p: MapProfile, round: boolean): MapInfo {
  const info = parseMap(item, defs, (id) => p.rank(id), (id) => p.hidden(id), (id) => p.label(id));
  for (const m of info.mods) m.interest = p.interest(m.id);
  // Starred properties that reach the minimum count as desired mods.
  for (const sm of info.summary) {
    const key = propKey(sm.prop);
    if (!key) continue;
    const id = 'p-' + key;
    const star = p.interest(id);
    const min = p.mins[key] ?? 0;
    if (!star && !min) continue;
    sm.ok = propValue(sm.value) >= effectiveMin(Math.max(1, min), round);
    if (star && sm.ok) info.mods.push({ id, type: 'props', label: p.label(id), value: sm.value, rank: 0, interest: star });
  }
  return info;
}

// Same rule as the search: "all" needs every wanted item, "any" needs one of them.
function missingWants(mp: MapInfo, p: MapProfile, o: MapSearchPrefs, wantUsed: string[]): MissingWant[] {
  const lacking: MissingWant[] = [];
  for (const id of wantUsed) {
    const key = id.startsWith('p-') ? id.slice(2) : '';
    const sm = key ? mp.summary.find((s) => propKey(s.prop) === key) : undefined;
    const has = key ? !!sm && propValue(sm.value) >= effectiveMin(Math.max(1, p.mins[key] ?? 0), o.round) : mp.ids.includes(id);
    if (!has) lacking.push({ id, label: p.label(id), interest: p.interest(id), value: sm?.value ?? '' });
  }
  return o.all || lacking.length === wantUsed.length ? lacking : [];
}

// Rating 2-4 goes to "Avoid" (worst first), starred to "Find", rating 1 to "See all"; rating 0 is never listed.
export function mapVerdict(mp: MapInfo, p: MapProfile, o: MapSearchPrefs, search: MapSearch): MapVerdict {
  const key = mp.mods.filter((m) => m.rank >= DANGER_RANK);
  if (mp.unknown.length && !p.hidden(UNKNOWN_ID) && p.rank(UNKNOWN_ID) >= DANGER_RANK) {
    key.push({ id: UNKNOWN_ID, type: 'area', label: p.label(UNKNOWN_ID), value: '', rank: p.rank(UNKNOWN_ID) });
  }
  key.sort((a, b) => b.rank - a.rank);
  const wanted = mp.mods.filter((m) => (m.interest ?? 0) > 0 && m.rank < DANGER_RANK).sort((x, y) => (y.interest ?? 0) - (x.interest ?? 0));
  const rest = mp.mods.filter((m) => m.rank > 0 && m.rank < DANGER_RANK && !(m.interest ?? 0));
  const missing = mp.unidentified ? [] : missingWants(mp, p, o, search.wantUsed);
  const found = mp.unknown.length ? [...mp.ids, UNKNOWN_ID] : mp.ids;
  const hiddenAvoid = found.filter((id) => p.hidden(id) && p.rank(id) >= DANGER_RANK).length;
  const calm: MapVerdictKind = mp.unidentified ? 'unid' : hiddenAvoid ? 'hid' : missing.length ? 'miss' : 'good';
  return { key, wanted, rest, missing, hiddenAvoid, kind: key.length ? RISK_BY_COUNT[Math.min(key.length, RISK_BY_COUNT.length) - 1] : calm };
}

const TILES: { key: string; props: string[]; term: string }[] = [
  { key: 'rarity', props: ['Item Rarity'], term: 'stat.rarity' },
  { key: 'waystones', props: ['Waystone Drop Chance'], term: 'stat.waystones' },
  { key: 'effectiveness', props: ['Monster Effectiveness'], term: 'stat.effect' },
  { key: 'monsterRarity', props: ['Monster Rarity'], term: 'stat.rares' },
  { key: 'pack', props: ['Pack Size', 'Monster Pack Size'], term: 'stat.pack' },
  { key: 'quantity', props: ['Item Quantity'], term: 'stat.quantity' },
];

// Properties with a star or minimum always show (first, "—" when the waystone lacks them); the others fill up to four.
export function statTiles(mp: MapInfo, p: MapProfile): StatTile[] {
  const rows = TILES.map((t) => ({
    t,
    s: mp.summary.find((x) => t.props.includes(x.prop)),
    star: LEGACY_PROPS.has(t.key) ? 0 : p.interest('p-' + t.key),
    min: LEGACY_PROPS.has(t.key) ? 0 : (p.mins[t.key] ?? 0),
  }));
  const want = rows.filter((r) => r.star > 0 || r.min > 0).sort((a, b) => b.star - a.star);
  const out: StatTile[] = want.map((r) => ({ term: r.t.term, value: r.s?.value ?? '—', ok: r.s ? r.s.ok : false }));
  for (const r of rows) {
    if (out.length >= MAX_TILES) break;
    if (r.s && !want.includes(r)) out.push({ term: r.t.term, value: r.s.value, ok: r.s.ok });
  }
  return out;
}
