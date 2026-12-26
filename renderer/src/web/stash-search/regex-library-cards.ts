// Turns a saved search into what its row and details in the saved-searches view show.
import type { SavedModSel, SavedString, SavedVendorSel } from '../background/models';
import { BASE_CLASSES } from './base-classes';
import { type ModLang, type RegexModData, statLines } from './mod-regex';
import { rarityOptions } from './mod-search';
import type { ModKind } from './mod-selection';
import { CLASS_ICON, CLASS_ITEM, savedIcon } from './regex';
import { isModSel } from './saved-sel';
import { MOVE_SPEED_NAME, VENDOR_CLASSES, VENDOR_GROUPS } from './vendor-regex';

export interface LibChip {
  // b = base/type/rarity/uses, w = wanted, x = avoided.
  type: 'b' | 'w' | 'x';
  text: string;
}

export const LIB_GROUPS = ['vendor', 'map', 'tablet', 'relic', 'base'] as const;
export type LibGroup = (typeof LIB_GROUPS)[number];

export interface LibCard {
  s: SavedString;
  group: LibGroup;
  // Official English name of the item in the picture; without one the drawn icon shows.
  item: string;
  icon: string;
  chips: LibChip[];
  // Has the Create choices, so Edit can open them there.
  editable: boolean;
  // Set when the trade can be opened with the same choices.
  trade: { kind: ModKind; sel: SavedModSel } | null;
}

export interface CardDeps {
  lang: ModLang;
  t: (key: string, params?: Record<string, string | number>) => string;
  // Null while the file loads (the keys are shown meanwhile).
  data: (fileId: string) => RegexModData | null;
  selOf: (s: SavedString) => SavedString['sel'];
}

export const GROUP_LABEL: Record<LibGroup, string> = { vendor: 'regex.cat.vendor', map: 'regex.cat.maps', tablet: 'regex.cat.tablet', relic: 'regex.cat.relic', base: 'regex.cat.base' };
export const LIB_GROUP_ICON: Record<LibGroup, string> = { vendor: 'swords', map: 'map', tablet: 'layers', relic: 'gem', base: 'shield' };
const WAYSTONE = 'Waystone (Tier 15)';
// Older versions kept map searches without a kind, only with this category.
const MAP_CATEGORIES: readonly string[] = ['Mapas', 'Maps'];

const pick = (o: { en: string; pt: string }, lang: ModLang): string => (lang === 'pt' ? o.pt : o.en);

// Mod lines start with the number ("#% increased ..."): the rest is what tells them apart on a small chip.
export const shortLine = (line: string): string => line.replace(/^[+-]?#%?\s*/, '').replace(/^./, (c) => c.toUpperCase());

const typeName = (name: string): string =>
  name.replace(/^Relíquia: |^Tábua (de |do |da )?| (Tablet|Relic)$/g, '').replace(/^./, (c) => c.toUpperCase());

function modChips(kind: ModKind, sel: SavedModSel, d: CardDeps): LibChip[] {
  const data = d.data(kind === 'base' ? sel.cls : kind);
  const lines = new Map(data ? statLines(data).map((l) => [l.key, pick(l, d.lang)]) : []);
  const lineName = (key: string): string => shortLine(lines.get(key) ?? key);
  const bases = (data?.bases ?? []).filter((b) => sel.bases.includes(b.en)).map((b) => (kind === 'base' ? pick(b, d.lang) : typeName(pick(b, d.lang))));
  if (!data) bases.push(...sel.bases);
  if (!bases.length && kind === 'base') {
    const cls = BASE_CLASSES.find((c) => c.id === sel.cls);
    if (cls) bases.push(pick(cls, d.lang));
  }
  const rarity = rarityOptions(kind).filter((r) => sel.rarity.includes(r.id)).map((r) => pick(r, d.lang));
  return [
    ...[...bases, ...rarity].map((text): LibChip => ({ type: 'b', text })),
    ...(sel.minUses ? [{ type: 'b' as const, text: d.t('regex.sum.uses', { n: sel.minUses }) }] : []),
    ...(sel.minItemLevel ? [{ type: 'b' as const, text: d.t('rxl.chip.ilvl', { n: sel.minItemLevel }) }] : []),
    ...Object.entries(sel.mods).map(([k, min]): LibChip => ({ type: 'w', text: min ? `${lineName(k)} ≥ ${min}` : lineName(k) })),
    ...(sel.avoid ?? []).map((k): LibChip => ({ type: 'x', text: lineName(k) })),
  ];
}

function vendorChips(sel: SavedVendorSel, d: CardDeps): LibChip[] {
  const classes = VENDOR_CLASSES.flatMap((g) => g.options).filter((o) => sel.classes.includes(o.id));
  const chips: LibChip[] = classes.map((o) => ({ type: 'b', text: pick(o, d.lang) }));
  for (const g of VENDOR_GROUPS) {
    for (const o of g.options) {
      if (sel.options.includes(`${g.id}:${o.id}`)) chips.push({ type: g.id === 'rarity' ? 'b' : 'w', text: pick(o, d.lang) });
    }
  }
  if (sel.moveSpeed) chips.push({ type: 'w', text: `${pick(MOVE_SPEED_NAME, d.lang)} ≥ ${sel.moveSpeed}` });
  if (sel.minItemLevel) chips.push({ type: 'b', text: d.t('rxl.chip.ilvl', { n: sel.minItemLevel }) });
  if (sel.maxReqLevel) chips.push({ type: 'b', text: d.t('rxl.chip.req', { n: sel.maxReqLevel }) });
  return chips;
}

function picture(s: SavedString, group: LibGroup, sel: SavedString['sel']): { item: string; icon: string } {
  if (group === 'map') return { item: WAYSTONE, icon: 'map' };
  if (s.kind && sel && isModSel(sel)) {
    const cls = s.kind === 'base' ? sel.cls : '';
    return { item: sel.bases[0] ?? CLASS_ITEM[cls] ?? '', icon: CLASS_ICON[cls] || LIB_GROUP_ICON[group] };
  }
  if (s.kind) return { item: '', icon: LIB_GROUP_ICON[group] };
  const cls = sel && !isModSel(sel) ? (sel.classes[0] ?? '') : '';
  return { item: CLASS_ITEM[cls] ?? '', icon: CLASS_ICON[cls] || savedIcon(s.name) };
}

export function libGroup(s: SavedString): LibGroup {
  return s.kind ?? (MAP_CATEGORIES.includes(s.category) && !s.sel ? 'map' : 'vendor');
}

// A category the player typed (older versions had a free field); empty when it is one of the app's own names.
export function customCategory(s: SavedString, t: CardDeps['t']): string {
  if (s.sel || MAP_CATEGORIES.includes(s.category)) return '';
  return [...Object.values(GROUP_LABEL), 'rxl.ready'].some((k) => t(k) === s.category) ? '' : s.category;
}

export function libCard(s: SavedString, d: CardDeps): LibCard {
  const sel = d.selOf(s);
  const group = libGroup(s);
  const base = { s, group, ...picture(s, group, sel) };
  if (s.kind && s.kind !== 'map' && sel && isModSel(sel)) return { ...base, chips: modChips(s.kind, sel, d), editable: true, trade: { kind: s.kind, sel } };
  if (!s.kind && sel && !isModSel(sel)) return { ...base, chips: vendorChips(sel, d), editable: true, trade: null };
  const typed = customCategory(s, d.t);
  return { ...base, chips: typed ? [{ type: 'b', text: typed }] : [], editable: false, trade: null };
}
