// Pure and framework free so scripts/test-anoints.mjs can run it in Node.
import { plainText } from '../background/plain-text';

// Cheapest to rarest (same order as the PoB2 recipes).
export const EMOTIONS: readonly string[] = ['Ire', 'Guilt', 'Greed', 'Paranoia', 'Envy', 'Disgust', 'Despair', 'Fear', 'Suffering', 'Isolation', 'Melancholy', 'Ferocity', 'Contempt'];

export const EMOTION_ITEMS: Readonly<Record<string, string>> = {
  Ire: 'Diluted Liquid Ire',
  Guilt: 'Diluted Liquid Guilt',
  Greed: 'Diluted Liquid Greed',
  Paranoia: 'Liquid Paranoia',
  Envy: 'Liquid Envy',
  Disgust: 'Liquid Disgust',
  Despair: 'Liquid Despair',
  Fear: 'Concentrated Liquid Fear',
  Suffering: 'Concentrated Liquid Suffering',
  Isolation: 'Concentrated Liquid Isolation',
  Melancholy: 'Potent Liquid Melancholy',
  Ferocity: 'Potent Liquid Ferocity',
  Contempt: 'Potent Liquid Contempt',
};

// The game's search field limit.
const SEARCH_MAX = 250;

export interface AnointData {
  id: number;
  name: string;
  stats: string[];
  recipe: string[];
  // Path of the game picture, as PoB2 gives it.
  icon?: string;
}

export interface KeywordFilter {
  must: readonly string[];
  any: readonly string[];
  exclude: readonly string[];
}

export const EMPTY_FILTER: KeywordFilter = { must: [], any: [], exclude: [] };

export function emotionIndex(name: string): number {
  return EMOTIONS.indexOf(name);
}

// Each emotion weighs 3^(its place), so one rarer emotion outweighs any cheaper recipe part.
export function recipeCost(recipe: readonly string[]): number {
  return recipe.reduce((sum, e) => {
    const i = emotionIndex(e);
    return i < 0 ? Number.POSITIVE_INFINITY : sum + 3 ** i;
  }, 0);
}

export function sortAnoints(anoints: readonly AnointData[], descending: boolean): AnointData[] {
  const sign = descending ? -1 : 1;
  return anoints
    .map((anoint) => ({ anoint, cost: recipeCost(anoint.recipe) }))
    .sort((a, b) => sign * (a.cost - b.cost) || a.anoint.name.localeCompare(b.anoint.name))
    .map((x) => x.anoint);
}

export interface AnointList {
  version: string;
  recipes: AnointData[];
}

// "1_0" before "1_1" before "1_10".
function treeOrder(version: string): number {
  const [major, minor] = version.split('_').map(Number);
  return (major || 0) * 1000 + (minor || 0);
}

// The app's own list, unless the player's PoB2 has a newer tree or the same one: a game patch changes passives without
// a new tree version, and PoB2 gets it first.
export function newestList(own: AnointList, pob: AnointList | null | undefined): AnointList {
  if (!pob?.recipes.length) return own;
  const newer = treeOrder(pob.version) - treeOrder(own.version);
  return newer > 0 || (newer === 0 && pob.recipes.length >= own.recipes.length) ? pob : own;
}

// "Diluted Liquid Ire" -> "Ire", "Ira Líquida Diluída" -> "Ira".
export function shortEmotion(name: string): string {
  return name.replace(/^.*\bLiquid /, '').replace(/ L[ií]quid[oa].*$/, '');
}

// Files written by dataParser/build-passive-icons.cjs.
export function passiveImage(icon: string | undefined): string {
  const file = /([^/]+)\.dds$/i.exec(icon ?? '')?.[1];
  return file ? `icons/passives/${file.toLowerCase()}.jpg` : '';
}

export function statWords(stat: string): string[] {
  return stat
    .split(/\s+/)
    .map((w) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, ''))
    .filter((w) => /^[A-Z]/.test(w));
}

const startsWithCi = (word: string, prefix: string) => word.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase();

function countIn(text: string, needle: string): number {
  let n = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) n++;
  return n;
}

// Words that start with another are folded into the shorter ("Minions" -> "Minion"; hyphenated words kept), counted case sensitive.
export function buildDictionary(anoints: readonly AnointData[]): Map<string, number> {
  const words = new Set<string>();
  for (const a of anoints) for (const s of a.stats) for (const w of statWords(s)) words.add(w);
  const low = [...words].map((word) => ({ word, lower: word.toLowerCase() }));
  const keys = low.filter((l) => l.word.includes('-') || !low.some((s) => s !== l && l.lower.startsWith(s.lower)));
  const text = anoints.flatMap((a) => a.stats).join('\n');
  return new Map(keys.map(({ word }) => [word, countIn(text, word)]));
}

export function keywordOf(word: string, dict: ReadonlyMap<string, number>): string {
  if (dict.has(word)) return word;
  for (const key of dict.keys()) if (startsWithCi(word, key)) return key;
  return '';
}

export function keywordFilter(want: readonly string[], avoid: readonly string[], all: boolean): KeywordFilter {
  return { must: all ? want : [], any: all ? [] : want, exclude: avoid };
}

export interface WordPicks {
  want: readonly string[];
  avoid: readonly string[];
}

// Clicks on a word: want, avoid, off.
export function nextPick(word: string, want: readonly string[], avoid: readonly string[]): WordPicks {
  const without = (list: readonly string[]) => list.filter((w) => w !== word);
  if (want.includes(word)) return { want: without(want), avoid: [...avoid, word] };
  if (avoid.includes(word)) return { want, avoid: without(avoid) };
  return { want: [...want, word], avoid };
}

const hasWord = (stats: readonly string[], word: string) => stats.some((s) => s.includes(word));

// Case-sensitive substring match.
export function matchesKeywords(stats: readonly string[], filter: KeywordFilter): boolean {
  if (!filter.must.every((w) => hasWord(stats, w))) return false;
  if (filter.any.length && !filter.any.some((w) => hasWord(stats, w))) return false;
  return !filter.exclude.some((w) => hasWord(stats, w));
}

export function matchesText(name: string, stats: readonly string[], query: string): boolean {
  const words = plainText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plainText([name, ...stats].join('\n'));
  return words.every((w) => hay.includes(w));
}

export interface KeywordChip {
  word: string;
  count: number;
}

// Rare words (in 2 stats or fewer) only show once a keyword is chosen; a chosen "must" adds its two-word groups.
export function keywordChips(stats: readonly (readonly string[])[], dict: ReadonlyMap<string, number>, filter: KeywordFilter): KeywordChip[] {
  const chosen = [...filter.must, ...filter.any, ...filter.exclude];
  const anyChosen = chosen.length > 0;
  const counts = new Map<string, number>();
  for (const lines of stats) {
    // Once per passive: the number is how many passives the word leaves.
    const found = new Set<string>();
    for (const line of lines) {
      const words = statWords(line);
      for (let i = 0; i < words.length; i++) {
        const word = words[i];
        const next = words[i + 1];
        const joined = next && line.includes(`${word} ${next}`);
        if (joined && (filter.must.includes(word) || filter.must.includes(next))) {
          found.add(`${word} ${next}`);
          i++;
          continue;
        }
        const key = keywordOf(word, dict);
        if (key && (anyChosen || (dict.get(key) ?? 0) > 2)) found.add(key);
      }
    }
    for (const w of found) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([w]) => !chosen.some((c) => c.includes(w)))
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

// Spaces become '.' because the game splits the search at spaces; empty when it does not fit.
export function anointSearch(name: string): string {
  const body = name
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '.');
  const text = body ? `^(${body})$` : '';
  return text.length <= SEARCH_MAX ? text : '';
}
