// Data comes from renderer/public/data/regex/*.json; the search tokens are computed here.
import { PRICE_NOTES } from './price-note';
import { SEARCH_LIMIT } from './regex';

export type ModLang = 'en' | 'pt';

export interface RegexBase {
  en: string;
  pt: string;
  sub: string;
}

export interface RegexModData {
  bases: RegexBase[];
  // old: left the game, kept only for searches already saved with it.
  // dec: indexes of lines whose values can have decimals ("5.86%"); caps: types where the modifier rolls lower than `max`.
  mods: { gen: number; en: string[]; pt: string[]; max: number; subs: string[]; dec?: number[]; alt?: { en: string; pt: string }[]; caps?: Record<string, number>; old?: boolean }[];
  extra: { en: string[]; pt: string[] };
  // Every base search must include it so it does not hit other items.
  word?: { en: string; pt: string };
  // Affix names that make up magic item names ("Honed ... of the Lynx").
  affixes?: { en: string[]; pt: string[] };
  // Words of rare names: "<first> <second>" (Portuguese tablets: second + first, the space comes with the word).
  names?: Record<ModLang, { first: string[]; second: string[] }>;
}

// "#" marks a number.
export interface StatLine {
  key: string;
  en: string;
  pt: string;
  gen: number;
  max: number;
  // Empty = any.
  subs: string[];
  dec: boolean;
  // Other wordings of the same stat (the singular: "an additional Abyss").
  alt: { en: string; pt: string }[];
  // Highest value on each type.
  maxBySub: Record<string, number>;
  old: boolean;
}

/** The game search works line by line, so hybrid modifiers become their individual lines. */
export function statLines(data: RegexModData): StatLine[] {
  const out = new Map<string, StatLine>();
  for (const m of data.mods) {
    m.en.forEach((en, i) => {
      const cur = out.get(en);
      const dec = !!m.dec?.includes(i);
      const maxBySub = Object.fromEntries(m.subs.map((s) => [s, i === 0 ? Math.max(m.caps?.[s] ?? m.max, cur?.maxBySub[s] ?? 0) : 0]));
      if (!cur) {
        out.set(en, { key: en, en, pt: m.pt[i] ?? en, gen: m.gen, max: i === 0 ? m.max : 0, subs: [...m.subs], dec, alt: i === 0 ? (m.alt ?? []) : [], maxBySub, old: !!m.old });
        return;
      }
      cur.dec ||= dec;
      cur.old &&= !!m.old;
      if (i === 0) cur.maxBySub = { ...cur.maxBySub, ...maxBySub };
      if (i === 0) cur.max = Math.max(cur.max, m.max);
      cur.subs = cur.subs.length && m.subs.length ? [...new Set([...cur.subs, ...m.subs])] : [];
    });
  }
  return [...out.values()];
}

/** Every equipment modifier on top of the chosen class (its own come first and keep their prefix/suffix side); bases stay the class's. */
export function mergeModData(own: RegexModData, others: readonly RegexModData[]): RegexModData {
  const uniq = (lang: ModLang) => [...new Set([own, ...others].flatMap((d) => d.extra[lang]))];
  return {
    ...own,
    mods: [...own.mods, ...others.filter((d) => d !== own).flatMap((d) => d.mods)],
    extra: { en: uniq('en'), pt: uniq('pt') },
  };
}

const CLASS_NAMES: Record<ModLang, string[]> = {
  en: [
    'Helmets', 'Body Armours', 'Gloves', 'Boots', 'Tower Shields', 'Crest Shields', 'Targes', 'Shields', 'Bucklers', 'Foci', 'Quivers', 'Wands', 'Sceptres',
    'One Hand Swords', 'One Hand Axes', 'One Hand Maces', 'Spears', 'Claws', 'Daggers', 'Flails', 'Bows', 'Crossbows', 'Staves', 'Quarterstaves', 'Two Hand Swords',
    'Two Hand Axes', 'Two Hand Maces', 'Talismans', 'Traps', 'Amulets', 'Rings', 'Belts', 'Jewels', 'Life Flasks', 'Mana Flasks', 'Charms', 'Relics', 'Tablet',
  ],
  pt: [
    'Elmos', 'Peitorais', 'Luvas', 'Botas', 'Escudos Torreões', 'Escudos-brasão', 'Tarjas', 'Escudos', 'Broquéis', 'Focos', 'Aljavas', 'Varinhas', 'Cetros',
    'Espadas de Uma Mão', 'Machados de Uma Mão', 'Maças de Uma Mão', 'Lanças', 'Garras', 'Adagas', 'Manguais', 'Arcos', 'Bestas', 'Cajados', 'Bastões',
    'Espadas de Duas Mãos', 'Machados de Duas Mãos', 'Maças de Duas Mãos', 'Talismãs', 'Armadilhas', 'Amuletos', 'Anéis', 'Cintos', 'Joias', 'Frascos de Vida',
    'Frascos de Mana', 'Patuás', 'Relíquias', 'Tábua',
  ],
};

// Lines items show besides their modifiers (class, requirements, weapon and armour properties, the relic footer): a token must not hit them.
const COMMON: Record<ModLang, string[]> = {
  en: [
    'item class: #', ...CLASS_NAMES.en.map((c) => 'item class: ' + c), 'rarity: normal', 'rarity: magic', 'rarity: rare', 'rarity: unique', 'item level: #', 'quality: +#% (augmented)',
    'corrupted', 'unidentified', 'sockets: s s s', 'can be used in a map device',
    'requires: level # (unmet), # (augmented) str, # (unmet) dex, # int', 'requires: # (unmet) strength, # dexterity, # intelligence', 'requires: level #, # str, # dex, # int',
    'physical damage: #-# (augmented)', 'elemental damage: #-# (fire), #-# (cold), #-# (lightning)', 'fire damage: #-# (fire)', 'cold damage: #-# (cold)',
    'lightning damage: #-# (lightning)', 'chaos damage: #-# (chaos)', 'critical hit chance: #.#%', 'attacks per second: #.#', 'reload time: #.#', 'block chance: #%',
    'armour: #', 'evasion rating: #', 'energy shield: #', 'spirit: #', 'grants skill: level #',
    'place this item on the relic altar at the start of the trial of the sekhemas',
    'used automatically when condition is met. can only hold charges while in belt. refill at wells or by killing monsters.',
    'right click to drink. can only hold charges while in belt. refill at wells or by killing monsters.',
    // Essence, rune, desecrated and jewel lines outside the class mod lists, seen on real items.
    '+# to level of all attack skills', '+#% to critical hit chance', '#% increased armour, evasion and energy shield', 'companions have #% increased attack speed', '#% increased sand disk travel distance',
  ],
  pt: [
    'classe do item: #', ...CLASS_NAMES.pt.map((c) => 'classe do item: ' + c), 'raridade: normal', 'raridade: mágico', 'raridade: raro', 'raridade: único', 'nível do item: #',
    'qualidade: +#% (augmented)', 'corrompido', 'não identificado', 'encaixes: s s s',
    'requer: nível # (unmet), # (augmented) for, # (unmet) des, # int', 'requer: # (unmet) força, # destreza, # inteligência', 'requer: nível #, # for, # des, # int',
    'dano físico: #-# (augmented)', 'dano elemental: #-# (fire), #-# (cold), #-# (lightning)', 'dano de fogo: #-# (fire)', 'dano de frio: #-# (cold)',
    'dano elétrico: #-# (lightning)', 'dano de caos: #-# (chaos)', 'chance de golpe crítico: #.#%', 'ataques por segundo: #.#', 'tempo de recarga: #.#',
    'chance de bloqueio: #%', 'armadura: #', 'evasão: #', 'escudo de energia: #', 'espírito: #', 'concede habilidade: # nível #',
    'coloque este item no altar de relíquias no início da provação das sekhemas',
    'usado automaticamente quando a condição é cumprida. só pode manter cargas enquanto estiver no cinto. recarrega em poços ou ao matar monstros.',
    'clique com o botão direito para beber. só pode manter cargas enquanto estiver no cinto. recarrega em poços ou ao matar monstros.',
    // Wording of the real client (21/12/2026).
    'usado automaticamente quando a condição é atendida. só pode armazenar cargas enquanto estiver no cinto. recarrega em poços ou ao matar monstros.',
    'clique com o botão direito para beber. só pode armazenar cargas enquanto estiver no cinto. recarrega em poços ou ao matar monstros.',
    'insira-a em um encaixe de joias atribuída à árvore de habilidades passivas. clique com o botão direito para removê-la do encaixe.',
    'pode ser usada em um dispositivo de mapas pessoal para adicionar modificadores em um mapa.',
    'consome # de # cargas ao usar', 'recupera # de vida em # segundos', 'recupera # de mana em # segundos',
    '+# ao nível de todas as habilidades de ataque', '+#% à chance de golpe crítico', 'armadura, evasão e escudo de energia aumentados em #%', 'companheiros têm a velocidade de ataque aumentada em #%',
    'distância de deslocamento do disco de areia aumentado em #%',
  ],
};

// Parts of a line the game may write another way (Portuguese "Água(s)" resolved to "Águas", "m" or "metros"): a token stays out of them.
const UNSURE: Record<ModLang, RegExp> = { en: /\(s\)/g, pt: /\(s\)|(?<=# )(m|metros)(?= )/g };

const clean = (line: string): string => line.toLowerCase().replace(/\s+/g, ' ').trim();

/** Portuguese: accented letters become "." (the game search is a regex, so the token does not depend on accents). */
const dotted = (line: string, lang: ModLang): string => (lang === 'pt' ? line.replace(/[^a-z0-9 #%+,:'-]/g, '.') : line);

// Every regex character but "." (which stands for any character, see dotted).
const escapeRx = (piece: string): string => piece.replace(/[\\+()[\]{}*?|^$]/g, '\\$&');

function occurs(others: string, piece: string, before = '', after = ''): boolean {
  if (!piece.includes('.')) return others.includes(before + piece + after);
  return new RegExp(before + escapeRx(piece) + after).test(others);
}

const toRegex = (token: string, dec = false): string => escapeRx(token).replace(/#/g, dec ? '[\\d.]+' : '\\d+');

interface Token {
  from: number;
  to: number;
  start: boolean;
  end: boolean;
}

function render(line: string, t: Token, dec = false): string {
  return (t.start ? '^' : '') + toRegex(line.slice(t.from, t.to), dec) + (t.end ? '$' : '');
}

interface TokenRules {
  // Must be inside the token.
  must?: string;
  // Character ranges the token stays out of.
  blocked?: [number, number][];
  // A piece that would also hit an item name.
  hitsName?: (piece: string) => boolean;
}

// `anchors` allows "^" and "$" (not for names, which share their line with affix names).
function shortestToken(line: string, others: string, min: number, anchors: boolean, rules: TokenRules = {}): Token | null {
  const { must = '', blocked = [], hitsName = () => false } = rules;
  const at = must ? line.indexOf(must) : -1;
  let best: Token | null = null;
  let bestCost = Infinity;
  for (let len = Math.min(min, line.length); len <= line.length && len < bestCost; len++) {
    for (let from = 0; from + len <= line.length; from++) {
      const to = from + len;
      if (at >= 0 && (from > at || to < at + must.length)) continue;
      const piece = line.slice(from, to);
      if (!/[a-z]{2}/.test(piece) || (piece.match(/\./g)?.length ?? 0) > 2) continue;
      if (blocked.some(([a, b]) => from < b && to > a)) continue;
      const forms: Token[] = [];
      const edgeSpace = piece.startsWith(' ') || piece.endsWith(' ');
      if (!edgeSpace && !occurs(others, piece)) forms.push({ from, to, start: false, end: false });
      if (anchors && to === line.length && !piece.startsWith(' ') && !occurs(others, piece, '', '\n')) forms.push({ from, to, start: false, end: true });
      if (anchors && from === 0 && !piece.endsWith(' ') && !occurs(others, piece, '\n', '')) forms.push({ from, to, start: true, end: false });
      if (forms.length && hitsName(piece)) continue;
      for (const f of forms) {
        // Anchored forms pay one extra so a plain piece of the same size wins.
        const cost = render(line, f).length + (f.start || f.end ? 1 : 0);
        if (cost < bestCost) {
          best = f;
          bestCost = cost;
        }
      }
    }
  }
  return best ?? (anchors ? { from: 0, to: line.length, start: true, end: true } : null);
}

const wrap = (lines: string[]) => '\n' + lines.join('\n') + '\n';

const words = (line: string): string[] => line.split(' ').filter(Boolean);
const piecesOf = (list: string[], cut: (w: string, n: number) => string): Set<string> =>
  new Set(list.flatMap((w) => Array.from({ length: w.length }, (_, n) => cut(w, n + 1))));
// Above this, rare names are checked word by word instead of whole.
const MAX_NAME_LINES = 5000;

// Portuguese adjectives follow the base's gender ("Fortificado", "Arca Fortificada").
const genders = (phrase: string): string[] => [phrase, phrase.replace(/(\p{L}{3,})o\b/gu, '$1a')];

// The game puts these around the base name of any equipment.
const QUALITY_WORDS: Record<ModLang, string[]> = { en: ['exceptional', 'superior'], pt: ['excepcional', 'superior'] };

// Item names have lines of their own: the rare name ("Carrion Slicer") and the magic name, with the base between affix names.
// A piece hits a name when it is inside a name part or crosses the space between two of them ("ed p": "Honed Profane Cleaver").
function nameGuard(data: RegexModData, lang: ModLang, withBases: boolean): (piece: string) => boolean {
  const low = (list: readonly string[] = []) => list.map((w) => w.toLowerCase()).filter((w) => w.trim());
  const first = low(data.names?.[lang]?.first);
  const second = low(data.names?.[lang]?.second);
  const affixes = low(data.affixes?.[lang]).map(clean).flatMap((a) => (lang === 'pt' ? genders(a) : [a]));
  const parts = [...new Set([...affixes, ...(data.word ? [] : QUALITY_WORDS[lang]), ...(withBases ? data.bases.map((b) => clean(lang === 'pt' ? b.pt : b.en)) : [])])];
  const whole = first.length * second.length <= MAX_NAME_LINES;
  // Portuguese puts the second word first; the space may come with the word.
  const rare = whole ? first.flatMap((a) => second.flatMap((b) => (lang === 'pt' ? [b + a, `${b} ${a}`, `${a} ${b}`] : [`${a} ${b}`]))) : [];
  const phrases = wrap([...parts, ...rare, ...first, ...second].map(clean));
  const left = [...parts, ...(whole ? [] : lang === 'pt' ? [...first, ...second] : first).map(clean)];
  const right = [...parts, ...(whole ? [] : lang === 'pt' ? [...first, ...second] : second).map(clean)];
  const tails = piecesOf(left, (w, n) => w.slice(-n));
  const heads = piecesOf(right, (w, n) => w.slice(0, n));
  const ends = (bit: string) => (bit.includes('.') ? left.some((w) => new RegExp(escapeRx(bit) + '$').test(w)) : tails.has(bit));
  const starts = (bit: string) => (bit.includes('.') ? right.some((w) => new RegExp('^' + escapeRx(bit)).test(w)) : heads.has(bit));
  return (piece) => {
    if (/[^a-z.' -]/.test(piece)) return false;
    if (occurs(phrases, piece)) return true;
    for (let i = piece.indexOf(' '); i > 0; i = piece.indexOf(' ', i + 1)) {
      const b = piece.slice(i + 1);
      if (b && ends(piece.slice(0, i)) && starts(b)) return true;
    }
    return false;
  };
}

// Past 3 letters the search gets long; an affix sharing them just leaves that magic item out.
const MAX_EDGE = 3;

// Text before the space that does not end with any of `bad` (or after it, not starting with any): "[^d]|[^e]d|[^g]ed…".
function notEdge(bad: string[], good: string[], atEnd: boolean): string {
  const edge = (w: string, n: number) => (atEnd ? w.slice(-n) : w.slice(0, n));
  // A "." (accented letter) cannot go inside "[^…]", so the edge stops before it.
  const size = (b: string) => {
    let n = 1;
    while (n < Math.min(b.length, MAX_EDGE) && !edge(b, n + 1).includes('.') && good.some((g) => g.length >= n && edge(g, n) === edge(b, n))) n++;
    return n;
  };
  const order = (w: string) => {
    const e = edge(w, size(w));
    return atEnd ? [...e].reverse().join('') : e;
  };
  const cls = (chars: string[]) => `[^${chars.join('').replace(/[\]\\^-]/g, '\\$&')}]`;
  const alts = (rest: string[], done: string): string[] => {
    const chars = [...new Set(rest.map((r) => r[0]))];
    const out = [atEnd ? cls(chars) + done : done + cls(chars)];
    for (const c of chars) {
      const next = rest.filter((r) => r[0] === c).map((r) => r.slice(1));
      if (next.some((r) => !r)) continue;
      out.push(...alts(next, atEnd ? escapeRx(c) + done : done + escapeRx(c)));
    }
    return out;
  };
  const edges = [...new Set(bad.map(order))];
  // Nothing to tell them apart by: only the end (or the start) of the line is safe.
  if (edges.some((e) => e.startsWith('.'))) return '';
  return alts(edges, '').join('|');
}

// A base whose whole name is inside other bases ("Stocky Mitts" in "Runeforged Stocky Mitts", "Ring Flail" in "Tearing Flail").
function guardedName(name: string, holders: string[], affixes: string[]): string {
  const before = new Set<string>();
  const after = new Set<string>();
  let gluedBefore = false;
  let gluedAfter = false;
  for (const h of holders) {
    const at = h.indexOf(name);
    const pre = h.slice(0, at);
    const post = h.slice(at + name.length);
    if (pre.endsWith(' ')) before.add(words(pre).at(-1) ?? '');
    else if (pre) gluedBefore = true;
    if (post.startsWith(' ')) after.add(words(post)[0] ?? '');
    else if (post) gluedAfter = true;
  }
  // Suffixes ("of the Lynx") never come before the base.
  const ending = affixes.filter((a) => !a.startsWith('of ')).map((a) => words(a).at(-1) ?? '');
  const starting = affixes.map((a) => words(a)[0] ?? '');
  const edge = (bad: Set<string>, good: string[], atEnd: boolean) => {
    const alts = notEdge([...bad], good, atEnd);
    if (!alts) return atEnd ? '^' : '$';
    return atEnd ? `(^|(${alts}) )` : `($| (${alts}))`;
  };
  const lead = before.size ? edge(before, ending, true) : gluedBefore ? '\\b' : '';
  const trail = after.size ? edge(after, starting, false) : gluedAfter ? '\\b' : '';
  return lead + toRegex(name) + trail;
}

export interface ModTokens {
  // With a minimum, the number goes before or after the token, as on the item.
  term(key: string, min?: number): string;
  base(en: string): string;
}

// The only "#", or the only "#%" (the Portuguese client sometimes writes "a" as a number).
function valueSlot(line: string): number {
  const first = line.indexOf('#');
  if (first === line.lastIndexOf('#')) return first;
  const percent = line.indexOf('#%');
  return percent === line.lastIndexOf('#%') ? percent : -1;
}

export function modTokens(data: RegexModData, lang: ModLang): ModTokens {
  const lines = statLines(data);
  const text = (l: StatLine) => clean(lang === 'pt' ? l.pt : l.en);
  const extra = [...data.extra[lang], ...COMMON[lang], ...PRICE_NOTES[lang]].map(clean);
  const names = data.bases.map((b) => clean(lang === 'pt' ? b.pt : b.en));
  const forms = (l: StatLine) => [text(l), ...l.alt.map((a) => clean(a[lang]))];
  const all = lines.flatMap(forms);
  const cache = new Map<string, { line: string; token: Token } | null>();
  const hitsName = nameGuard(data, lang, true);
  const find = (raw: string, own: string[]) => {
    if (!cache.has(raw)) {
      const line = dotted(raw, lang);
      const others = wrap([...all.filter((o) => !own.includes(o)), ...extra.filter((o) => !own.includes(o)), ...names]);
      const blocked = [...raw.matchAll(UNSURE[lang])].map((m): [number, number] => [m.index, m.index + m[0].length]);
      const token = shortestToken(line, others, lang === 'pt' ? 4 : 3, true, { blocked, hitsName });
      cache.set(raw, token ? { line, token } : null);
    }
    return cache.get(raw) ?? null;
  };
  // "dec": the digits after the point must not count as a number of their own.
  const withMin = ({ line, token }: { line: string; token: Token }, min: number, dec: boolean) => {
    const base = render(line, token, dec);
    const hash = valueSlot(line);
    if (min <= 0 || hash < 0) return base;
    const num = numberAtLeast(min);
    const whole = '(^|[^.\\d])';
    if (hash >= token.from && hash < token.to) {
      const before = toRegex(line.slice(token.from, hash), dec);
      const lead = dec && !before && !token.start ? whole : '';
      const fraction = dec ? '(\\.\\d+)?' : '';
      return (token.start ? '^' : '') + before + lead + num + fraction + toRegex(line.slice(hash + 1, token.to), dec) + (token.end ? '$' : '');
    }
    if (hash < token.from) return `${dec ? whole : ''}${num}.*${base}`;
    if (!dec) return `${base}.*${num}`;
    return hash === token.to ? base + num : `${base}.*[^.\\d]${num}`;
  };
  const baseGuard = nameGuard(data, lang, false);
  return {
    term(key, min = 0) {
      const l = lines.find((x) => x.key === key);
      if (!l) return '';
      const own = forms(l);
      // A minimum above 1 leaves the singular out: it always means one.
      if (min > 1) {
        const hit = find(own[0], own);
        return hit ? withMin(hit, min, l.dec) : '';
      }
      const terms: string[] = [];
      for (const raw of own) {
        // One token often covers both wordings.
        if (terms.some((t) => new RegExp(t, 'i').test(raw.replace(/#/g, '7')))) continue;
        const hit = find(raw, own);
        if (hit) terms.push(render(hit.line, hit.token, l.dec));
      }
      return terms.join('|');
    },
    base(en) {
      const i = data.bases.findIndex((b) => b.en === en);
      if (i < 0) return '';
      const name = dotted(names[i], lang);
      const holders = names.filter((o, j) => j !== i && o !== names[i] && o.includes(names[i]));
      if (holders.length) return guardedName(name, holders.map((h) => dotted(h, lang)), (data.affixes?.[lang] ?? []).map((a) => dotted(clean(a), lang)));
      const others = wrap([...names.filter((_, j) => j !== i), ...all, ...extra]);
      const token = shortestToken(name, others, 4, false, { must: data.word?.[lang], hitsName: baseGuard });
      return token ? render(name, token) : toRegex(name);
    },
  };
}

/** Regex for integers >= n, any number of digits: 45 → "(4[5-9]|[5-9]\d|\d{3,})". */
export function numberAtLeast(n: number): string {
  n = Math.max(0, Math.min(99999, Math.floor(n)));
  if (n <= 0) return '\\d+';
  const s = String(n);
  const len = s.length;
  const digits = (k: number) => (k === 0 ? '' : k === 1 ? '\\d' : `\\d{${k}}`);
  const range = (a: number) => (a === 9 ? '9' : `[${a}-9]`);
  const parts: string[] = [s.slice(0, len - 1) + range(Number(s[len - 1]))];
  for (let i = len - 2; i >= 0; i--) {
    const d = Number(s[i]);
    if (d < 9) parts.push(s.slice(0, i) + range(d + 1) + digits(len - 1 - i));
  }
  parts.push(`\\d{${len + 1},}`);
  return `(${parts.join('|')})`;
}

// Exactly one whole number on the line.
export const hasMin = (l: StatLine): boolean => l.en.split('#').length === 2 && l.max >= 2;

export type ModMode = 'any' | 'all' | 'affix' | 'atleast';

export interface ModSearchInput {
  // Each already an "a|b" group.
  required: string[];
  picked: { key: string; gen: number; min: number }[];
  mode: ModMode;
  // Keys the item must not have.
  avoid?: string[];
}

export interface ModSearch {
  text: string;
  // Even the required terms pass the game limit.
  over: boolean;
  // Wanted or avoided keys left out (no token, or past the limit).
  cut: string[];
}

const quote = (terms: string[]) =>
  terms
    .filter(Boolean)
    .map((t) => `"${t}"`)
    .join(' ');

// Over the limit: required terms stay, then wanted mods in pick order, then avoided ones; whatever does not fit goes to `cut`.
export function buildModSearch(input: ModSearchInput, tokens: ModTokens): ModSearch {
  const required = input.required.filter(Boolean);
  const cut: string[] = [];
  const tokenOf = (key: string, min = 0) => {
    const t = tokens.term(key, min);
    if (!t) cut.push(key);
    return t;
  };
  const want = input.picked.map((p) => ({ gen: p.gen, key: p.key, t: tokenOf(p.key, p.min) })).filter((p) => p.t);
  // Not yet confirmed in game: "!" before a term hides items that match it (one term per avoided mod).
  const avoid = (input.avoid ?? []).filter((k) => !input.picked.some((p) => p.key === k)).map((key) => ({ key, t: tokenOf(key) })).filter((a) => a.t);
  const wantTerms = (list: typeof want): string[] => {
    if (input.mode === 'all') return list.map((w) => w.t);
    if (input.mode === 'affix') return [1, 2].map((g) => list.filter((w) => w.gen === g).map((w) => w.t).join('|'));
    return [list.map((w) => w.t).join('|')];
  };
  const compose = (w: typeof want, a: typeof avoid) => quote([...required, ...wantTerms(w), ...a.map((x) => '!' + x.t)]);
  const base = quote(required);
  if (base.length > SEARCH_LIMIT) return { text: base, over: true, cut: [...cut, ...want.map((w) => w.key), ...avoid.map((a) => a.key)] };
  const kept: typeof want = [];
  for (const w of want) {
    if (compose([...kept, w], []).length > SEARCH_LIMIT) cut.push(w.key);
    else kept.push(w);
  }
  const keptAvoid: typeof avoid = [];
  for (const a of avoid) {
    if (compose(kept, [...keptAvoid, a]).length > SEARCH_LIMIT) cut.push(a.key);
    else keptAvoid.push(a);
  }
  return { text: compose(kept, keptAvoid), over: false, cut };
}
