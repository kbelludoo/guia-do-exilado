// Reverse of item-lang.ts: English game text shown in Portuguese when the game language is Portuguese.
import { LABELS, statKey, templateRegex, type PtDicts, type StatTexts } from './item-lang';

export interface GameDicts {
  stats: Map<string, { pt: string; en: string }[]>;
  byId?: StatTexts;
  names: Map<string, string>;
  labels: Map<string, string>;
}

const EXTRA_LABELS: Record<string, string> = {
  'Total DPS': 'DPS Total',
  'Elemental DPS': 'DPS Elemental',
  'Physical DPS': 'DPS Físico',
  Block: 'Chance de Bloqueio',
  'Pack Size': 'Tamanho de Grupos de Monstros',
  'Gold Found': 'Ouro Encontrado',
  'Evasion Rating': 'Evasão',
  Requires: 'Requer',
};

export function buildGameDicts(d: PtDicts): GameDicts {
  // Pseudo mods share some English texts with real modifiers: a text without a trade id is an item modifier, so pseudo wording goes last.
  const pseudo = new Set<string>();
  for (const [id, text] of d.byId?.pt ?? []) if (id.startsWith('pseudo.')) pseudo.add(text);
  const stats = new Map<string, { pt: string; en: string }[]>();
  for (const list of d.statPtToEn.values()) {
    for (const c of list) {
      const k = statKey(c.en);
      const known = stats.get(k) ?? [];
      if (known.some((x) => x.pt === c.pt)) continue;
      const own = known.filter((x) => !pseudo.has(x.pt));
      const sums = known.filter((x) => pseudo.has(x.pt));
      const cand = { pt: c.pt, en: c.en };
      stats.set(k, pseudo.has(c.pt) ? [...own, ...sums, cand] : [...own, cand, ...sums]);
    }
  }
  const names = new Map<string, string>();
  for (const [pt, en] of d.names) if (!names.has(en)) names.set(en, pt);
  const labels = new Map<string, string>();
  for (const [pt, en] of Object.entries(LABELS)) if (!labels.has(en)) labels.set(en, pt);
  for (const [en, pt] of Object.entries(EXTRA_LABELS)) if (!labels.has(en)) labels.set(en, pt);
  return { stats, byId: d.byId, names, labels };
}

const MAX_CACHED = 4000;
const regexCache = new Map<string, RegExp>();

function cachedRegex(template: string): RegExp {
  let re = regexCache.get(template);
  if (!re) {
    if (regexCache.size > MAX_CACHED) regexCache.clear();
    re = templateRegex(template);
    regexCache.set(template, re);
  }
  return re;
}

function fillTemplate(en: string, pt: string, text: string): string | null {
  const m = cachedRegex(en).exec(text.replace(/ㅤ/g, '').replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const values = m.slice(1);
  if ((pt.match(/#/g) ?? []).length !== values.length) return null;
  let i = 0;
  const done = pt.replace(/([+-]?)#/g, (_, sign: string) => {
    const v = values[i++] ?? '#';
    return /^[+-]/.test(v) ? v : sign + v;
  });
  // The site writes some texts in the singular; with more than one the game uses the plural.
  if (values.length === 1 && Math.abs(parseFloat(values[0])) > 1) return done.replace(/\bespaço de patuá/, 'espaços de patuá');
  // And with 1 the game uses the singular where the site has the plural ("1 flecha adicional"); mirror of item-lang.ts.
  if (values.length !== 1 || values[0] !== '1') return done;
  const m1 = /(^|\s)1 (\p{L}+)(?: (\p{L}+))?$/u.exec(done);
  const words = m1 ? [m1[2], m1[3]].filter((w): w is string => !!w) : [];
  // Only the plain endings (-as, -os, -ais); other plurals are left as the site writes them.
  if (!m1 || !words.every((w) => /(?:[ao]s|ais)$/.test(w) && w !== 'mais')) return done;
  const singular = (w: string) => (w.endsWith('ais') ? w.slice(0, -3) + 'al' : w.slice(0, -1));
  return done.slice(0, m1.index) + `${m1[1]}1 ${words.map(singular).join(' ')}`;
}

export function gameStat(text: string, tradeId: string | undefined, g: GameDicts): string {
  const en = tradeId ? g.byId?.en.get(tradeId) : undefined;
  const pt = tradeId ? g.byId?.pt.get(tradeId) : undefined;
  if (en && pt) {
    const el = en.split('\n');
    const pl = pt.split('\n');
    if (el.length === pl.length) {
      for (let i = 0; i < el.length; i++) {
        const done = fillTemplate(el[i], pl[i], text);
        if (done) return done;
      }
    }
  }
  for (const c of g.stats.get(statKey(text)) ?? []) {
    const done = fillTemplate(c.en, c.pt, text);
    if (done) return done;
  }
  // The site only has the "increased" text.
  if (/\breduced\b/.test(text)) {
    const inc = gameStat(text.replace(/\breduced\b/, 'increased'), undefined, g);
    if (inc !== text.replace(/\breduced\b/, 'increased')) return inc.replace(/\baumentad([oa]s?)\b/, 'reduzid$1');
  }
  // Tablet implicits come in two lines, the second with the uses left; half translated would read worse than English.
  const lines = text.split('\n');
  if (lines.length > 1) {
    const done = lines.map((l) => gameStat(l.trim(), undefined, g));
    if (done.every((l, i) => l !== lines[i].trim())) return done.join('\n');
  }
  return text;
}

export function gameProp(text: string, g: GameDicts): string {
  const m = /^([^:]+):\s*(.*)$/.exec(text);
  const label = m ? g.labels.get(m[1].trim()) : undefined;
  return label ? `${label}: ${m![2]}` : text;
}
