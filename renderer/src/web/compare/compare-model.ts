// What the overlay card and the Upgrader panel both read from PoB2's answer.
import type { CompareMetricRow, ComparePresentation, CompareSlotEntry, PobEvaluateData } from '../background/bridge';
import type { I18n } from '../i18n/i18n';
import type { ChangeRow } from './change-rows.component';
import { rowDelta, rowLabel, rowValues, warningText } from './compare-text';
import { type RowGroup, type Tone, isResLow, rowGroup, rowTone } from './compare-view';

export type VerdictTone = 'good' | 'mid' | 'bad';

export interface ResView {
  key: string;
  label: string;
  cur: string;
  value: string;
  delta: string;
  tone: Tone;
  low: boolean;
}

export interface WarningView {
  crit: boolean;
  text: string;
}

const VERDICT_TONE: Record<string, VerdictTone> = {
  MEANINGFUL_UPGRADE: 'good',
  MINOR_UPGRADE: 'good',
  SIDEGRADE: 'mid',
  UNCERTAIN: 'mid',
  NOT_EVALUATED: 'mid',
  MINOR_DOWNGRADE: 'bad',
  MEANINGFUL_DOWNGRADE: 'bad',
  NOT_VIABLE: 'bad',
};

const GROUP_ORDER: RowGroup[] = ['offense', 'defense', 'utility'];

// The slot picked by the player, else the recommended one.
export function pickSlot(data: PobEvaluateData, chosen: string): CompareSlotEntry | null {
  const list = data.slots ?? [];
  return list.find((s) => s.pob_slot === chosen) ?? list.find((s) => s.is_recommended) ?? list[0] ?? null;
}

export function verdictTone(p: ComparePresentation | null): VerdictTone {
  return VERDICT_TONE[String(p?.verdict || '').toUpperCase()] ?? 'mid';
}

export function verdictTitle(i18n: I18n, p: ComparePresentation | null): string {
  if (!p) return '';
  const key = 'compare.verdict.' + String(p.verdict || '').toUpperCase();
  const text = i18n.t(key);
  return text !== key ? text : p.verdict_label || p.verdict;
}

// 50 = same as the equipped item; null when PoB gave none.
export function scoreOf(p: ComparePresentation | null): number | null {
  const s = p?.score;
  return typeof s === 'number' && Number.isFinite(s) ? Math.round(s) : null;
}

export function resistViews(i18n: I18n, p: ComparePresentation | null): ResView[] {
  const locale = i18n.locale();
  return (p?.resists ?? []).map((r) => {
    const cur = Math.round(r.cur);
    const cand = Math.round(r.cand);
    const diff = cand - cur;
    return {
      key: r.key,
      label: i18n.t('compare.resShort.' + r.key),
      cur: cur.toLocaleString(locale),
      value: `${cand.toLocaleString(locale)}%`,
      delta: diff ? `${diff > 0 ? '+' : '−'}${Math.abs(diff)}` : '',
      tone: diff > 0 ? 'pos' : diff < 0 ? 'neg' : 'neu',
      low: isResLow(r.key, r.cand, r.cap ?? undefined),
    };
  });
}

export function warningViews(i18n: I18n, p: ComparePresentation | null): WarningView[] {
  return (p?.warnings ?? []).map((w) => ({ crit: w.severity === 'critical', text: warningText(i18n, w) }));
}

export function sortRows(rows: readonly CompareMetricRow[]): CompareMetricRow[] {
  return GROUP_ORDER.flatMap((g) => rows.filter((r) => rowGroup(r.key) === g));
}

// Points (crit, resistances) are written "p.p." so they are not read as a percent change.
export function rowView(i18n: I18n, row: CompareMetricRow, compactFrom?: number): ChangeRow {
  const locale = i18n.locale();
  const v = rowValues(row, locale, compactFrom);
  return { key: row.key, label: rowLabel(i18n, row), cur: v.cur, cand: v.cand, delta: rowDelta(row, locale, i18n.t('compare.pp')), tone: rowTone(row) };
}
