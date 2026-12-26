import type { AppConfig, SavedString, UiLang } from './models';

// Saved in the config, so on language change only names still original are translated.
type Pair = { pt: string; en: string };

const MACROS: Record<string, Pair> = {
  'm-exit': { pt: 'Sair para a seleção', en: 'Exit to character select' },
  'm-dnd': { pt: 'Não perturbe', en: 'Do not disturb' },
  'm-played': { pt: 'Tempo jogado', en: 'Time played' },
  'm-deaths': { pt: 'Mortes', en: 'Deaths' },
};

// Added by the player with one click: known by the command, and only while the name is the original.
const READY_MACROS: Record<string, Pair> = {
  '/invite {last}': { pt: 'Convidar quem sussurrou', en: 'Invite last whisper' },
  '/tradewith {last}': { pt: 'Trocar com quem sussurrou', en: 'Trade with last whisper' },
  '/hideout {last}': { pt: 'Esconderijo de quem sussurrou', en: 'Hideout of last whisper' },
};

const SEEDS: Record<string, Pair> = {
  'seed-ms': { pt: 'Botas com velocidade de movimento', en: 'Boots with movement speed' },
  'seed-res': { pt: 'Resistências elementais', en: 'Elemental resistances' },
  'seed-life': { pt: 'Vida máxima', en: 'Maximum life' },
  'seed-lvl': { pt: '+ nível de gemas', en: '+ level of gems' },
};

// The ready searches in the language of the game.
const SEED_TEXTS: Record<string, { pt: string[]; en: string[] }> = {
  'seed-ms': { pt: ['"velocidade de movimento aum"'], en: ['"movement speed"'] },
  'seed-res': { pt: ['"ia a dano (de fogo|de frio|el.trico)"', '"todas as resist.*elementais$"'], en: ['"to (fire|cold|lightning) res"', '"all elemental res"'] },
  'seed-life': { pt: ['"\\d de vida m.xima"'], en: ['"to maximum life"'] },
  'seed-lvl': { pt: ['"n.vel de todas"'], en: ['"level of all"'] },
};

const CATEGORY: Pair = { pt: 'Vendedor', en: 'Vendor' };

// Tablets and relics follow the game names, not the interface.
const CATEGORIES: Pair[] = [CATEGORY, { pt: 'Biblioteca', en: 'Library' }, { pt: 'Mapas', en: 'Maps' }, { pt: 'Bases de itens', en: 'Item bases' }];

export const ALARM_PRESETS: Record<string, Pair> = {
  p1: { pt: 'Pausa rápida', en: 'Quick break' },
  p2: { pt: 'Verificar trade', en: 'Check trade' },
  p3: { pt: 'Sessão de farm', en: 'Farm session' },
  p4: { pt: 'Hora de descansar', en: 'Time to rest' },
};

const code = (l: UiLang): 'pt' | 'en' => (l === 'en' ? 'en' : 'pt');

export function osLang(): UiLang {
  const l = typeof navigator !== 'undefined' ? String(navigator.language || '').toLowerCase() : '';
  return l.startsWith('pt') ? 'pt-BR' : 'en';
}

export function swapName(text: string, pair: Pair | undefined, to: UiLang): string {
  if (!pair) return text;
  return text === pair.pt || text === pair.en ? pair[code(to)] : text;
}

export function translateDefaults(cfg: AppConfig, to: UiLang): AppConfig {
  return {
    ...cfg,
    macros: { ...cfg.macros, items: cfg.macros.items.map((m) => ({ ...m, label: swapName(m.label, MACROS[m.id] ?? READY_MACROS[m.command], to) })) },
    regex: {
      ...cfg.regex,
      saved: cfg.regex.saved.map((s) => ({
        ...s,
        name: swapName(s.name, SEEDS[s.id], to),
        category: swapName(s.category, CATEGORIES.find((p) => s.category === p.pt || s.category === p.en), to),
      })),
    },
  };
}

export const seedTexts = (id: string, game: 'pt' | 'en'): string[] => [...(SEED_TEXTS[id]?.[game] ?? [])];

// Only a ready search with its original text follows the game language; one the player changed stays as it is.
export function seedsInGame(saved: SavedString[], game: 'pt' | 'en'): SavedString[] {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const other = game === 'pt' ? 'en' : 'pt';
  return saved.map((s) => (SEED_TEXTS[s.id] && same(s.variants, SEED_TEXTS[s.id][other]) ? { ...s, variants: seedTexts(s.id, game) } : s));
}

export const seedName = (id: string, to: UiLang, fallback: string): string => (SEEDS[id] ? SEEDS[id][code(to)] : fallback);
export const vendorCategory = (to: UiLang): string => CATEGORY[code(to)];
