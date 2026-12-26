import type { PobLoadBuildData } from '../background/bridge';
import { isResLow } from '../compare/compare-view';
import type { I18n } from '../i18n/i18n';

type Group = Record<string, unknown>;

export interface SheetStat {
  key: string;
  label: string;
  value: string;
}

export interface SheetRes {
  key: string;
  label: string;
  value: string;
  low: boolean;
}

const RES_KEYS = ['fire', 'cold', 'lightning', 'chaos'] as const;
const MAX_HIT_KEYS = ['physical_max_hit', 'fire_max_hit', 'cold_max_hit', 'lightning_max_hit', 'chaos_max_hit'];
const COMPACT_FROM = 10_000;

function buildGroups(build: PobLoadBuildData | null): { off: Group; def: Group; res: Group } {
  const n = (build?.build?.normalized ?? {}) as Record<string, Group>;
  return { off: n['offense'] ?? {}, def: n['defense'] ?? {}, res: n['resources'] ?? {} };
}

function fmtNum(v: unknown, locale: string, digits = 0): string {
  const n = Number(v);
  if (v === undefined || v === null || !Number.isFinite(n)) return '—';
  if (Math.abs(n) < COMPACT_FROM) return n.toLocaleString(locale, { maximumFractionDigits: digits });
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 3 }).format(n);
}

function fmtPct(v: unknown, locale: string): string {
  const n = Number(v);
  if (v === undefined || v === null || !Number.isFinite(n)) return '—';
  return `${n.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
}

function mainDps(off: Group): unknown {
  return off['primary_dps'] ?? off['full_dps'] ?? off['total_dps'];
}

// Same limit as the sheet, which shows it as 0. Full DPS counts too: PoB2 measures the build by it.
export function dealsNoDamage(build: PobLoadBuildData | null): boolean {
  if (!build?.build?.normalized) return false;
  const { off } = buildGroups(build);
  return ![mainDps(off), off['full_dps']].some((v) => Math.round(Number(v ?? 0)) > 0);
}

// Like the comparison's "largest hit taken".
function worstMaxHit(def: Group): number | null {
  const vals = MAX_HIT_KEYS.map((k) => Number(def[k])).filter((n) => Number.isFinite(n) && n > 0);
  return vals.length ? Math.min(...vals) : null;
}

export function barStats(build: PobLoadBuildData | null, i18n: I18n): SheetStat[] {
  const { off, def } = buildGroups(build);
  const locale = i18n.locale();
  return [
    { key: 'dps', label: 'DPS', value: fmtNum(mainDps(off), locale) },
    { key: 'ehp', label: 'EHP', value: fmtNum(def['ehp'], locale) },
    { key: 'life', label: i18n.t('compare.row.life'), value: fmtNum(def['life'], locale) },
    { key: 'es', label: i18n.t('pob.bar.es'), value: fmtNum(def['energy_shield'], locale) },
  ];
}

export function sheetStats(build: PobLoadBuildData | null, i18n: I18n): { off: SheetStat[]; def: SheetStat[] } {
  const { off, def, res } = buildGroups(build);
  const locale = i18n.locale();
  const t = (k: string) => i18n.t('compare.row.' + k);
  const offense: SheetStat[] = [
    { key: 'dps', label: t('primary_offense'), value: fmtNum(mainDps(off), locale) },
    { key: 'crit', label: t('crit_chance'), value: fmtPct(off['crit_chance'], locale) },
    { key: 'speed', label: t('speed'), value: fmtNum(off['speed'], locale, 2) },
    { key: 'mana', label: t('mana'), value: fmtNum(res['mana'], locale) },
  ];
  const defense: SheetStat[] = [
    { key: 'ehp', label: t('ehp'), value: fmtNum(def['ehp'], locale) },
    { key: 'life', label: t('life'), value: fmtNum(def['life'], locale) },
    { key: 'es', label: t('energy_shield'), value: fmtNum(def['energy_shield'], locale) },
    { key: 'armour', label: t('armour'), value: fmtNum(def['armour'], locale) },
    { key: 'evasion', label: t('evasion'), value: fmtNum(def['evasion'], locale) },
    { key: 'maxhit', label: t('worst_max_hit'), value: fmtNum(worstMaxHit(def), locale) },
  ];
  const shown = (s: SheetStat) => s.value !== '—' && s.value !== '0';
  return { off: offense.filter(shown), def: defense.filter(shown) };
}

export function sheetResists(build: PobLoadBuildData | null, i18n: I18n): SheetRes[] {
  const res = (buildGroups(build).def['resists'] ?? {}) as Group;
  return RES_KEYS.map((k) => {
    const n = Number(res[k]);
    const ok = res[k] !== undefined && res[k] !== null && Number.isFinite(n);
    return { key: k, label: i18n.t('compare.resShort.' + k), value: ok ? `${Math.round(n)}%` : '—', low: ok && isResLow(k, n) };
  });
}

export function sheetNumber(n: number, locale: string): string {
  return fmtNum(n, locale);
}
