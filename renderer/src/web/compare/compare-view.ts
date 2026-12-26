import type { CompareMetricRow, ComparePresentation } from '../background/bridge';
import type { I18n } from '../i18n/i18n';

export type RowGroup = 'offense' | 'defense' | 'utility';
export type Tone = 'pos' | 'neg' | 'neu';

const OFFENSE = new Set(['primary_offense', 'speed', 'crit_chance', 'crit_multi', 'mana_cost']);
const UTILITY = new Set(['spirit', 'mana', 'movement_speed']);

export function rowGroup(key: string): RowGroup {
  if (OFFENSE.has(key)) return 'offense';
  if (UTILITY.has(key)) return 'utility';
  return 'defense';
}

// What each slot is usually chosen for, right after damage and effective life.
const SLOT_ROWS: [RegExp, string[]][] = [
  [/^Weapon/, ['speed', 'crit_chance']],
  [/^Body Armour/, ['energy_shield', 'armour', 'evasion']],
  [/^Gloves/, ['speed']],
  [/^Boots/, ['movement_speed']],
];
const ALWAYS = ['primary_offense', 'ehp'];
const COMMON = ['life', 'energy_shield', 'spirit', 'mana'];
const COMPACT_ROWS = 5;

const DEFAULT_RES_CAP = 75;
// PoB rounds, so slightly below the cap still counts as capped.
const RES_EPS = 0.5;

// Chaos only counts when negative.
export function isResLow(key: string, value: number, cap: number = DEFAULT_RES_CAP): boolean {
  return key === 'chaos' ? value < 0 : value < cap - RES_EPS;
}

export function isChanged(row: CompareMetricRow): boolean {
  if (row.cap_state === 'CAP_LOST' || row.cap_state === 'CAP_REACHED') return true;
  if (row.percent_delta !== null && row.percent_delta !== undefined && Number.isFinite(row.percent_delta)) {
    return Math.abs(row.percent_delta) >= 0.05;
  }
  return Math.abs(row.absolute_delta ?? 0) >= 0.5;
}

// Resistances are left out: the card has a box for each.
export function compactRows(rows: CompareMetricRow[], pobSlot: string): CompareMetricRow[] {
  const slot = SLOT_ROWS.find(([re]) => re.test(pobSlot))?.[1] ?? [];
  const keys = [...new Set([...ALWAYS, ...slot, ...COMMON])];
  return keys
    .flatMap((key) => rows.find((r) => r.key === key) ?? [])
    .filter((r) => ALWAYS.includes(r.key) || isChanged(r))
    .slice(0, COMPACT_ROWS);
}

export function rowTone(row: CompareMetricRow): Tone {
  if (row.cap_state === 'CAP_LOST' || row.cap_state === 'BELOW_CAP_WORSENED') return 'neg';
  if (!isChanged(row)) return 'neu';
  if (row.direction === 'positive') return 'pos';
  if (row.direction === 'negative') return 'neg';
  return 'neu';
}

export function summaryText(i18n: I18n, rows: CompareMetricRow[]): string {
  const meaningful = rows.filter((r) => isChanged(r) && r.key !== 'worst_max_hit');
  const noun = (r: CompareMetricRow) => i18n.t('compare.noun.' + r.key);
  const gains = unique(meaningful.filter((r) => rowTone(r) === 'pos').map(noun)).slice(0, 3);
  const losses = unique(meaningful.filter((r) => rowTone(r) === 'neg').map(noun)).slice(0, 3);
  const gain = joinList(i18n, gains);
  const lose = joinList(i18n, losses);
  if (gain && lose) return i18n.t('compare.sum.both', { gain, lose });
  if (gain) return i18n.t('compare.sum.gain', { gain });
  if (lose) return i18n.t('compare.sum.lose', { lose });
  return '';
}

function unique(list: string[]): string[] {
  return [...new Set(list)];
}

function joinList(i18n: I18n, list: string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  return list.slice(0, -1).join(', ') + i18n.t('compare.sum.and') + list[list.length - 1];
}

export interface PobLine {
  label: string;
  value: string;
  pct: string;
  tone: 'positive' | 'negative' | 'neutral';
}

const POB_LINE = /^([+-][\d,]*\.?\d+)(%?)\s+(.+?)(?:\s+\(([+-][\d,]*\.?\d+)%\))?$/;

export function pobLines(lines: ComparePresentation['pob_lines'], locale: string): PobLine[] {
  return (lines ?? []).map((ln) => {
    const m = POB_LINE.exec(ln.text);
    if (!m) return { label: ln.text, value: '', pct: '', tone: ln.tone };
    const n = Number(m[1].replace(/,/g, ''));
    const value = signedNum(n, locale, m[2]);
    const pct = m[4] ? signedNum(Number(m[4].replace(/,/g, '')), locale, '%', 1) : '';
    return { label: m[3], value, pct, tone: ln.tone };
  });
}

function signedNum(n: number, locale: string, unit: string, digits?: number): string {
  const abs = Math.abs(n);
  let opts: Intl.NumberFormatOptions = { maximumFractionDigits: abs < 10 ? 2 : abs < 100 ? 1 : 0 };
  if (digits !== undefined) opts = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  else if (abs >= 10_000) opts = { notation: 'compact', maximumSignificantDigits: 3 };
  const text = new Intl.NumberFormat(locale, opts).format(abs) + unit;
  if (n > 0) return '+' + text;
  if (n < 0) return '−' + text;
  return text;
}

export type PobLineGroup = 'offense' | 'defense' | 'cost';

const COST_LINE = /cost|reservation|requirement/i;
const DEFENSE_LINE = /life|energy shield|armour|evasion|deflect|resist|res\.|block|max hit|hit pool|ehp|ward|spirit|regen|recovery|leech|movement/i;

export function groupPobLines(lines: PobLine[]): { id: PobLineGroup; lines: PobLine[] }[] {
  const pick = (l: PobLine): PobLineGroup => {
    if (COST_LINE.test(l.label)) return 'cost';
    if (DEFENSE_LINE.test(l.label)) return 'defense';
    return 'offense';
  };
  const order: PobLineGroup[] = ['offense', 'defense', 'cost'];
  return order.map((id) => ({ id, lines: lines.filter((l) => pick(l) === id) })).filter((g) => g.lines.length);
}
