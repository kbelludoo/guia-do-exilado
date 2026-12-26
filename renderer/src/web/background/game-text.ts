import { GAME_TERMS, type GameTerm } from './game-terms';

// Generic game words; official names come from names-pt.json (translateNames).
const NOUNS = ['waystone', 'currency', 'gem', 'rune', 'socket', 'essence', 'omen', 'alloy', 'flux', 'charm', 'tattoo'];
const ADJECTIVES = ['corrupted', 'desecrated', 'mirrored', 'fractured'];

type Pair = [from: string, to: string];
type UiLang = 'pt-BR' | 'en';

// Gender of the first word of a Portuguese name, so the article written for the English one follows it.
const HEAD_GENDER: Record<string, 'm' | 'f'> = {
  Orbe: 'm', Presságio: 'm', Patuá: 'm', Frasco: 'm', Anel: 'm', Amuleto: 'm', Cinto: 'm', Fragmento: 'm', Núcleo: 'm', Livro: 'm', Coração: 'm', Crânio: 'm',
  'Pedra-guia': 'f', Moeda: 'f', Gema: 'f', Runa: 'f', Essência: 'f', Tatuagem: 'f', Tábua: 'f', Relíquia: 'f', Barbatana: 'f', Carta: 'f', Adaga: 'f', Centelha: 'f', Fluxo: 'm',
};
// [masculine, feminine]; the plurals add an "s" (um/uma aside).
const DETERMINERS: [string, string][] = [['o', 'a'], ['os', 'as'], ['um', 'uma'], ['do', 'da'], ['dos', 'das'], ['no', 'na'], ['nos', 'nas'], ['ao', 'à'], ['aos', 'às'], ['pelo', 'pela'], ['pelos', 'pelas'], ['novo', 'nova']];
const CONTRACTIONS: Record<string, string> = { em: 'n', no: 'n', na: 'n', nos: 'n', nas: 'n', de: 'd', do: 'd', da: 'd', dos: 'd', das: 'd', por: 'pel', pelo: 'pel', pela: 'pel', ao: 'a', à: 'a', aos: 'a', às: 'a', o: '', a: '', os: '', as: '' };

function variants(t: GameTerm, adjective: boolean): { en: string; pt: string }[] {
  const plEn = t.enPl ?? t.en + (t.en.endsWith('s') ? '' : 's');
  const plPt = t.ptPl ?? t.pt + (t.pt.endsWith('s') ? '' : 's');
  const out = [
    { en: t.en, pt: t.pt },
    { en: plEn, pt: plPt },
  ];
  if (adjective && t.ptF) {
    out.push({ en: t.en, pt: t.ptF });
    out.push({ en: plEn, pt: t.ptFPl ?? t.ptF + 's' });
  }
  return out;
}

function build(): { toPt: Pair[]; toEn: Pair[] } {
  const toPt: Pair[] = [];
  const toEn: Pair[] = [];
  const add = (key: string, adjective: boolean) => {
    const t = GAME_TERMS[key];
    if (!t) return;
    for (const [i, v] of variants(t, adjective).entries()) {
      if (v.en.toLowerCase() === v.pt.toLowerCase()) continue;
      // Feminine forms only apply from Portuguese to English (English has no gender; masculine is the base).
      const feminine = i >= 2;
      if (!feminine) toPt.push([v.en, v.pt]);
      // "moeda" and "currency" do not turn into each other in Portuguese text (a plain coin is not the game term).
      if (key === 'currency') continue;
      toEn.push([v.pt, v.en]);
    }
  };
  for (const k of NOUNS) add(k, false);
  for (const k of ADJECTIVES) add(k, true);
  return { toPt, toEn };
}

function compile(pairs: Pair[]): { re: RegExp; map: Map<string, string> } {
  const map = new Map<string, string>();
  // Same source word in two forms: the first (singular, masculine) wins.
  for (const [from, to] of pairs) if (!map.has(from.toLowerCase())) map.set(from.toLowerCase(), to);
  const words = [...map.keys()].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return { re: new RegExp('(?<![\\p{L}\\p{N}_{:-])(' + words.join('|') + ')(?![\\p{L}\\p{N}_}:])', 'giu'), map };
}

const BUILT = build();
const TO_PT = compile(BUILT.toPt);
const TO_EN = compile(BUILT.toEn);

const sameCase = (word: string, like: string): string => (/^\p{Lu}/u.test(like) ? word.charAt(0).toUpperCase() + word.slice(1) : word);

// "um Waystone" → "uma Pedra-guia". Bold marks may sit between the two words.
function agree(before: string, gender: 'm' | 'f' | undefined): string {
  if (!gender) return before;
  const m = before.match(/(?<![\p{L}])(\p{L}+)( \**)$/u);
  const pair = m && DETERMINERS.find((d) => d.includes(m[1].toLowerCase()));
  if (!m || !pair) return before;
  const head = before.slice(0, m.index);
  return (pair[0] === 'novo' ? agree(head, gender) : head) + sameCase(pair[gender === 'f' ? 1 : 0], m[1]) + m[2];
}

// "no Ziggurat Refuge" with "O Refúgio Zigurate" → "no Refúgio Zigurate": the name's own article joins the word before it.
function joinArticle(before: string, pt: string): { before: string; pt: string } {
  const own = /^(Os|As|O|A) (.+)$/.exec(pt);
  const prev = own && /(?<![\p{L}])(\p{L}+)( \**)$/u.exec(before);
  const base = prev ? CONTRACTIONS[prev[1].toLowerCase()] : undefined;
  if (!own || !prev || base === undefined) return { before, pt };
  const article = own[1].toLowerCase();
  const joined = base === 'a' && article.startsWith('a') ? article.replace('a', 'à') : base + article;
  return { before: before.slice(0, prev.index) + sameCase(joined, prev[1]) + prev[2], pt: own[2] };
}

const RE_NAME_AFTER = /^ (?:(?:of|the|of the) )?(?!Level\b|Tier\b)\p{Lu}[\p{L}'’]+/u;
const RE_NAME_BEFORE = /(\p{Lu}[\p{L}'’]+) \**$/u;
const RE_ENGLISH_BEFORE = /(?:\p{Lu}\p{L}+ (?:of|from)|\baugment) $/u;
const RE_SENTENCE_START = /(?:^|[.!?:;•→(\n]|\d\))[\s*"“]*$/;

// The word sits inside a longer English name with no official translation ("Currency Exchange", "Essence of Water"): the whole name stays.
function insideName(text: string, start: number, end: number, compound: boolean): boolean {
  if (RE_NAME_AFTER.test(text.slice(end))) return true;
  const before = text.slice(Math.max(0, start - 60), start);
  if (RE_ENGLISH_BEFORE.test(before) || (text.slice(start, end) === 'Fractured' && before.endsWith(', the '))) return true;
  const prev = RE_NAME_BEFORE.exec(before);
  if (!prev) return false;
  // The first word of a sentence is capital anyway ("Use Waystones"), unless the pair can only be a name ("Power Rune").
  return compound || !RE_SENTENCE_START.test(before.slice(0, prev.index));
}

// Text for a search: as written, plus the game names and words in both languages.
export function inBothLanguages(text: string, pairs: readonly NamePair[]): string {
  const pt = textToPt(text, pairs, 'pt-BR');
  // The plural changes the middle of the word: "pedra-guia" is not found in "pedras-guia".
  return [text, pt, /pedras-guia/i.test(pt) ? 'pedra-guia' : '', swapGameTerms(text, 'en')].join('\n');
}

const RE_COMPOUND = /^(?:Rune|Tattoo|Essence|Omen|Charm)$/;

export interface NamePair {
  en: string;
  pt: string;
  readonly re: RegExp;
}

// One-word maps ("Slash", "Spring", "Port") are plain words in a sentence; these two are only places.
export const sentenceAreas = (areas: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(areas).filter(([en]) => en.includes(' ') || en === 'Fortress' || en === 'Wolvenhold'));

export function namePairs(dicts: readonly Record<string, string>[]): NamePair[] {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return dicts
    .flatMap((d) => Object.entries(d))
    .filter(([en, pt]) => en.length > 3 && pt && pt !== en)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([en, pt]) => {
      // Thousands of names and few in each text: each pattern is only built when its name shows up.
      let re: RegExp | null = null;
      return {
        en,
        pt,
        get re() {
          return (re ??= new RegExp('(?<![\\p{L}])(The )?' + esc(en) + '(?![\\p{L}])', 'gu'));
        },
      };
    });
}

// Private-use marks hold the names already translated, so a shorter name never matches inside a longer one.
const MARK = 0xe000;

// English text parts with the game names and words in Portuguese.
export function textToPt(text: string, pairs: readonly NamePair[], ui: UiLang): string {
  if (!text) return text;
  const done: string[] = [];
  let out = text;
  for (const { en, pt, re } of pairs) {
    if (!out.includes(en)) continue;
    out = replaceAt(out, re, (m, before) => {
      if (insideName(out, m.index, m.index + m[0].length, false)) return null;
      const head = ui === 'pt-BR' ? joinArticle(agree(before, HEAD_GENDER[pt.split(' ')[0]]), pt) : { before, pt };
      // In English text only one article stays: "the Refúgio", "The Couraçado", but "O Carrasco" for "The Executioner".
      const bare = pt.replace(/^(?:Os|As|O|A) /, '');
      if (ui === 'en') done.push(/\bthe \**$/i.test(before) ? bare : m[1] && bare === pt ? m[1] + pt : pt);
      else done.push(head.pt);
      return { before: head.before, word: String.fromCharCode(MARK + done.length - 1) };
    });
  }
  out = swapGameTerms(out, 'pt', ui);
  return out.replace(/[\ue000-\uf8ff]/g, (c) => done[c.charCodeAt(0) - MARK] ?? c);
}

function replaceAt(text: string, re: RegExp, swap: (m: RegExpMatchArray & { index: number }, before: string) => { before: string; word: string } | null): string {
  let out = '';
  let from = 0;
  for (const m of text.matchAll(re)) {
    const res = swap(m as RegExpMatchArray & { index: number }, text.slice(from, m.index));
    if (!res) continue;
    out += res.before + res.word;
    from = m.index + m[0].length;
  }
  return out + text.slice(from);
}

// "os Desecrated" → "os Profanados": the English adjective has one form only.
function adjectiveForm(t: GameTerm, before: string): string {
  const prev = /(\p{L}+) \**$/u.exec(before)?.[1].toLowerCase() ?? '';
  if (/^(?:mais|menos|depois|antes)$/.test(prev)) return t.pt;
  if (/^as$|[^s]as$/.test(prev)) return t.ptFPl ?? t.pt;
  if (/^(?:são|os)$|(?:[^s]os|es|ns)$/.test(prev)) return t.ptPl ?? t.pt;
  return /^(?:a|da|na|uma)$/.test(prev) ? (t.ptF ?? t.pt) : t.pt;
}

export function swapGameTerms(text: string, mode: 'en' | 'pt', ui: UiLang = 'pt-BR'): string {
  if (!text) return text;
  const { re, map } = mode === 'pt' ? TO_PT : TO_EN;
  return replaceAt(text, re, (m, before) => {
    const word = m[0];
    const to = map.get(word.toLowerCase());
    if (!to || (mode === 'pt' && insideName(text, m.index, m.index + word.length, RE_COMPOUND.test(word)))) return null;
    const portuguese = mode === 'pt' && ui === 'pt-BR';
    const adjective = portuguese ? ADJECTIVES.find((a) => a === word.toLowerCase()) : undefined;
    const form = adjective ? adjectiveForm(GAME_TERMS[adjective], before) : to;
    const gender = portuguese && !adjective ? HEAD_GENDER[to.replace(/s$/, '')] ?? HEAD_GENDER[to.replace(/^Pedras-/, 'Pedra-')] : undefined;
    const upper = word.charAt(0) !== word.charAt(0).toLowerCase();
    return { before: agree(before, gender), word: (upper ? form.charAt(0).toUpperCase() : form.charAt(0).toLowerCase()) + form.slice(1) };
  });
}
