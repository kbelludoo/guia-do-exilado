// Map (waystone) search of the Regex tab, simulated the way the game searches. Usage: npm run test:map-regex
// Uses waystones copied from the game (fixtures) plus one built waystone per current mod, in English and Portuguese,
// and checks that the Ctrl+Alt+C card reads them the same way the search does.
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { buildMapTokens, buildMapSearch, atLeastNum, MAP_PROPS, SEARCH_LIMIT } = await import('../renderer/src/web/map-check/map-regex.ts');
const { CURRENT_WAYSTONE_MODS, MAP_MOD_DEFAULT_RANKS, MAP_PROP_MODS } = await import('../renderer/src/web/map-check/map-mods-pt.ts');
const { DEFAULT_SEARCH_PREFS, mapVerdict, markOf, rateMap, searchFor, statTiles } = await import('../renderer/src/web/map-check/map-verdict.ts');
const { parseItem } = await import('../renderer/src/parser/item-parser.ts');
const { NAME_FIRST, NAME_SECOND, NAME_PT, AFFIX_PREFIX_EN, AFFIX_SUFFIX_EN, AFFIX_PT } = await import('../renderer/src/web/map-check/waystone-names.ts');

const root = path.resolve(import.meta.dirname, '..');
const defs = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/map-mods.json'), 'utf8')).mods;
const current = defs.filter((d) => CURRENT_WAYSTONE_MODS.has(d.id));
// What DataService.mapMods() gives the app: the starred properties plus every mod, the old ones marked.
const appDefs = [
  ...MAP_PROP_MODS.map((p) => ({ id: p.id, type: 'props', patterns: [], prop: p.key, legacy: p.legacy })),
  ...defs.map((m) => ({ ...m, legacy: m.id !== '000' && !CURRENT_WAYSTONE_MODS.has(m.id) })),
];
// Waystones copied from the game with Ctrl+Alt+C (scripts/fixtures, English client).
const copied = ['waystones-en.txt', 'waystones-log-en.txt'].flatMap((f) =>
  fs
    .readFileSync(path.join(root, 'scripts/fixtures', f), 'utf8')
    .split(/^=====\r?$/m)
    .map((b) => b.trim())
    .filter((b) => b.includes('Item Class: Waystones')),
);

// Each half of a profile on its own, to compare it with what the card says.
const wantPart = (p) => ({ ...p, rank: () => 0, interest: (id) => (markOf(p, id) === 'want' ? p.interest(id) : 0) });
const avoidPart = (p) => ({ ...p, interest: () => 0 });

let errors = 0;
let checked = 0;
const check = (ok, msg) => {
  checked++;
  if (!ok) {
    errors++;
    if (errors <= 60) console.log('ERRO: ' + msg);
  }
};

// The game: every quoted term must match some line (case-insensitive), a "!" term must match none.
function gameShows(search, lines) {
  return [...search.matchAll(/"([^"]*)"/g)].every(([, term]) => {
    const neg = term.startsWith('!');
    const rx = new RegExp(neg ? term.slice(1) : term, 'i');
    const hit = lines.some((l) => rx.test(l));
    return neg ? !hit : hit;
  });
}

// What the game shows (and searches): no Ctrl+Alt+C extras, no ranges, no "(augmented)".
function shown(block) {
  return block
    .split(/\r?\n/)
    .filter((l) => l && l !== '--------' && !/^(Item Class|Rarity):/.test(l) && !l.startsWith('{'))
    .map((l) =>
      l
        .replace(/ \(augmented\)/g, '')
        .replace(/(\d+)\([^)]*\)/g, '$1')
        .replace(/ — Unscalable Value/, ''),
    );
}

const escape = (s) => s.replace(/[.*+?()[\]\\|^$]/g, '\\$&');
// A mod line with numbers must be the whole line; one without numbers may be part of it.
const lineOf = (p) => (p.includes('#') ? new RegExp('^' + escape(p).replace(/#%?/g, '[-+]?\\d+%?') + '$', 'i') : new RegExp(escape(p), 'i'));
const fill = (p, n) => p.replace(/#%?/g, (m) => (m.endsWith('%') ? '23%' : String(2 + (n % 3))));

const PROPS_EN = { rarity: 'Item Rarity', pack: 'Pack Size', monsterRarity: 'Monster Rarity', waystones: 'Waystone Drop Chance', effectiveness: 'Monster Effectiveness' };
const PROPS_PT = { rarity: 'Raridade de Itens', pack: 'Tamanho de Grupos de Monstros', monsterRarity: 'Raridade de Monstros', waystones: 'Chance de Obtenção de Pedra-guia', effectiveness: 'Efetividade do Monstro' };
// The price note of a waystone for sale is one more line the search sees.
const NOTE_CURRENCIES = ['divine', 'exalted', 'chaos', 'vaal', 'transmute', 'artificers', 'whetstone', 'scrap', 'greater-exalted-orb', 'lesser-jewellers-orb'];
const DESC_EN = 'Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.';
const DESC_PT = 'Pode ser usada em um Dispositivo de Mapas para entrar em um Mapa. Pedras-guia só podem ser usadas uma vez.';

for (const lang of ['en', 'pt']) {
  const pat = (d) => (lang === 'pt' ? (d.ptPatterns ?? []) : d.patterns);
  const tokens = buildMapTokens(defs, lang);
  const props = lang === 'pt' ? PROPS_PT : PROPS_EN;
  // A mod is on the waystone when every line of one of its variants is there.
  const hasMod = (item, id) => {
    const d = defs.find((x) => x.id === id);
    return pat(d).some((v) => v.every((p) => item.lines.some((l) => lineOf(p).test(l))));
  };
  const propOf = (item, label) => {
    const line = item.lines.find((l) => l.toLowerCase().startsWith(label.toLowerCase() + ':'));
    return line ? Number(/(-?\d+)%/.exec(line)?.[1] ?? NaN) : NaN;
  };

  // Built waystones: one per current mod and variant, names cycling through every game word.
  const first = lang === 'pt' ? NAME_PT : NAME_FIRST;
  const second = lang === 'pt' ? NAME_PT : NAME_SECOND;
  let k = 0;
  const built = [];
  for (const d of current)
    for (const v of pat(d)) {
      const n = k++;
      const a = first[n % first.length];
      const b = second[(n * 7) % second.length];
      const name = lang === 'pt' ? b + ' ' + a : a + ' ' + b;
      built.push({
        name,
        lines: [
          name,
          lang === 'pt' ? 'Pedra-guia (Nível 15)' : 'Waystone (Tier 15)',
          (lang === 'pt' ? 'Nível dos Monstros' : 'Monster Level') + ': 79',
          `${props.rarity}: +${(n * 13) % 90}%`,
          `${props.pack}: +${(n * 7) % 30}%`,
          `${props.monsterRarity}: +${(n * 11) % 60}%`,
          `${props.effectiveness}: +${(n * 5) % 40}%`,
          `${props.waystones}: +${(n * 37) % 200}%`,
          ...v.map((p) => fill(p, n)),
          lang === 'pt' ? 'Corrompido' : 'Corrupted',
          lang === 'pt' ? DESC_PT : DESC_EN,
          `${lang === 'pt' ? 'Nota' : 'Note'}: ${n % 2 ? '~b/o' : '~price'} ${1 + (n % 9)} ${NOTE_CURRENCIES[n % NOTE_CURRENCIES.length]}`,
        ],
      });
    }
  const fixtures = lang === 'en' ? copied.map((b) => ({ name: shown(b)[0], lines: shown(b) })) : [];
  const items = [...fixtures, ...built];
  if (lang === 'en') check(fixtures.length >= 50, `poucas waystones copiadas (${fixtures.length})`);

  const withProps = (mins, round = false) => {
    const map = new Map(tokens);
    for (const p of MAP_PROPS) map.set('p-' + p.key, (lang === 'pt' ? p.ptPrefix : p.prefix) + atLeastNum(Math.max(1, mins[p.key] ?? 0), round) + '%');
    return map;
  };
  const search = (o, mins = {}, round = false) =>
    buildMapSearch({ avoid: [], want: [], findMode: 'any', mins: {}, useAvoid: true, useFind: true, ...o }, withProps(mins, round)).text;

  // 1. Every current mod has a search (Portuguese: only where the trade site has the text).
  for (const d of current) if (pat(d).length) check(!!tokens.get(d.id), `${lang}: mod ${d.id} sem busca`);

  // 2. Avoiding one mod hides exactly the waystones that have it; wanting it shows exactly those.
  for (const d of current) {
    if (!tokens.get(d.id)) continue;
    const avoid = search({ avoid: [d.id], useFind: false });
    const want = search({ want: [d.id], useAvoid: false });
    for (const it of items) {
      const has = hasMod(it, d.id);
      check(gameShows(avoid, it.lines) === !has, `${lang}: evitar ${d.id} (${avoid}) erra em "${it.name}" (${has ? 'tem' : 'não tem'})`);
      check(gameShows(want, it.lines) === has, `${lang}: procurar ${d.id} (${want}) erra em "${it.name}" (${has ? 'tem' : 'não tem'})`);
    }
  }

  // 3. No mod search hits any rare or magic name the game can make (Portuguese rare names may come glued: "EmblemaCósmico").
  const names =
    lang === 'pt'
      ? [
          ...NAME_PT.flatMap((a) => NAME_PT.flatMap((b) => [a + ' ' + b, a + b])),
          ...AFFIX_PT.flatMap((a) => ['Pedra-guia (Nível 15) ' + a, a + ' Pedra-guia (Nível 15)', 'Pedra-guia ' + a]),
        ]
      : [
          ...NAME_FIRST.flatMap((a) => NAME_SECOND.map((b) => a + ' ' + b)),
          ...AFFIX_PREFIX_EN.flatMap((p) => AFFIX_SUFFIX_EN.map((x) => `${p} Waystone (Tier 15) ${x}`)),
          ...AFFIX_PREFIX_EN.map((p) => p + ' Waystone'),
          ...AFFIX_SUFFIX_EN.map((x) => 'Waystone ' + x),
        ];
  for (const [id, tok] of tokens) {
    if (!CURRENT_WAYSTONE_MODS.has(id)) continue;
    const rx = new RegExp(tok, 'i');
    const hit = names.find((n) => rx.test(n));
    check(!hit, `${lang}: "${tok}" (mod ${id}) acha o nome "${hit}"`);
  }

  // 4. Property minimums, rounded or not, alone and together ("any" merges the ones with the same number).
  for (const [key, label] of Object.entries(props))
    for (const min of [1, 9, 10, 16, 23, 25, 80, 100, 140])
      for (const round of [false, true]) {
        const s = search({ want: ['p-' + key], useAvoid: false }, { [key]: min }, round);
        const eff = round && min >= 10 ? min - (min % 10) : min;
        for (const it of items) check(gameShows(s, it.lines) === propOf(it, label) >= eff, `${lang}: ${label} >= ${min} (${s}) erra em "${it.name}"`);
      }
  const trio = { effectiveness: 25, rarity: 25, monsterRarity: 25 };
  const good25 = (it) => ['rarity', 'monsterRarity', 'effectiveness'].some((key) => propOf(it, props[key]) >= 25);
  const anyProps = search({ want: ['p-effectiveness', 'p-rarity', 'p-monsterRarity'], useAvoid: false }, trio);
  for (const it of items) check(gameShows(anyProps, it.lines) === good25(it), `${lang}: três propriedades >= 25 (${anyProps}) erra em "${it.name}"`);

  // 5. The author's setup: avoid Temporal Chains and Cooldown; any of rarity, monster rarity or effectiveness >= 25. Short.
  const author = search({ avoid: ['048', '057'], want: ['p-effectiveness', 'p-rarity', 'p-monsterRarity'] }, trio);
  for (const it of items) {
    const bad = hasMod(it, '048') || hasMod(it, '057');
    check(gameShows(author, it.lines) === (!bad && good25(it)), `${lang}: config do autor (${author}) erra em "${it.name}"`);
  }
  if (lang === 'en') {
    check(author.length <= 60, `config do autor longa demais (${author.length}): ${author}`);
    console.log(`config do autor: ${author} (${author.length} caracteres)`);
  }

  // 6. Avoiding every current mod still fits in 250 characters or reports what was cut.
  const everything = buildMapSearch(
    { avoid: current.map((d) => d.id), want: [], findMode: 'any', mins: {}, useAvoid: true, useFind: false },
    withProps({}),
  );
  check(everything.text.length <= SEARCH_LIMIT, `${lang}: evitar tudo passa de 250 (${everything.text.length})`);
  console.log(`${lang}: evitar todos os ${current.length} mods: ${everything.text.length} caracteres, ${everything.cut.length} cortados, ${everything.noToken.length} sem busca`);

  // 7. Searches known to work in the game never use "{n}" or "\+": keep to the plain forms.
  for (const t of [...tokens.values(), ...MAP_PROPS.map((p) => p.prefix + atLeastNum(150))]) check(!/\{\d|\\\+/.test(t), `${lang}: forma não testada no jogo: ${t}`);
}

// 8. Every number from 0 to 400 against every minimum, rounded or not.
for (const round of [false, true])
  for (let min = 1; min <= 199; min++) {
    const eff = round && min >= 10 ? min - (min % 10) : min;
    const rx = new RegExp('m rar.*' + atLeastNum(min, round) + '%', 'i');
    for (let v = 0; v <= 400; v++) {
      check(rx.test(`Item Rarity: +${v}%`) === v >= eff, `mínimo ${min}${round ? ' arredondado' : ''} erra com +${v}%`);
      check(rx.test(`Item Rarity: ${v}%`) === v >= eff, `mínimo ${min}${round ? ' arredondado' : ''} erra com ${v}%`);
    }
  }

// 9. The Ctrl+Alt+C card (English client): reads every copied waystone and agrees with the search.
{
  const tokens = buildMapTokens(defs, 'en');
  const profile = (mi) => ({
    rank: (id) => (id.startsWith('p-') ? 0 : (mi.ranks?.[id] ?? MAP_MOD_DEFAULT_RANKS[id] ?? 0)),
    hidden: (id) => !!mi.hidden?.[id],
    interest: (id) => mi.interest?.[id] ?? 0,
    mins: mi.mins ?? {},
    label: (id) => id,
  });
  const card = (raw, p, o) => {
    const mp = rateMap(parseItem(raw), appDefs, p, o.round);
    return { mp, v: mapVerdict(mp, p, o, searchFor(appDefs, p, o, tokens, 'en')) };
  };
  const D = DEFAULT_SEARCH_PREFS;
  const none = profile({});

  for (const raw of copied) {
    const { mp } = card(raw, none, D);
    const name = shown(raw)[0];
    check(mp.unknown.length === 0, `card: "${name}" tem mod desconhecido: ${mp.unknown.join(' | ')}`);
    // Each current mod the card sees is exactly what the search finds.
    for (const d of current) {
      const tok = tokens.get(d.id);
      if (!tok) continue;
      check(mp.ids.includes(d.id) === new RegExp(tok, 'i').test(shown(raw).join('\n')), `card × busca: mod ${d.id} em "${name}"`);
    }
  }

  // The author's profile: Pack Size ★ and Temporal Chains to avoid.
  const author = profile({ ranks: { '048': 4, '033': 2, '047': 2, '050': 2, '000': 2, 'p-rarity': 1 }, interest: { 'p-pack': 1, 'p-quantity': 3 } });
  const noPack = copied.filter((b) => !/^Pack Size:/m.test(b) && !/Temporal Chains/.test(b) && /^Rarity: Rare/m.test(b));
  check(noPack.length > 0, 'falta pedra rara sem Pack Size nas cópias');
  for (const raw of noPack) {
    const { v } = card(raw, author, D);
    const shownNow = gameShows(searchFor(appDefs, author, D, tokens, 'en').text, shown(raw));
    check(!shownNow, `caso do autor: a busca devia apagar "${shown(raw)[0]}"`);
    if (v.key.length) continue;
    check(v.kind === 'miss' && v.missing.map((m) => m.id).join() === 'p-pack', `caso do autor: card de "${shown(raw)[0]}" devia dizer que falta Pack Size (${v.kind}, ${v.missing.map((m) => m.id)})`);
  }

  // Many profiles: the card says something is missing exactly when the "find" part of the search hides the waystone,
  // and lists danger to avoid exactly when the "avoid" part hides it.
  const profiles = [
    [author, D],
    [author, { ...D, all: true }],
    [profile({ interest: { 'p-rarity': 3, 'p-monsterRarity': 2, 'p-pack': 2 } }), { ...D, all: true }],
    [profile({ interest: { 'p-rarity': 3, 'p-monsterRarity': 2, 'p-pack': 1 } }), D],
    [profile({ interest: { 'p-rarity': 1 }, mins: { rarity: 37 } }), D],
    [profile({ interest: { 'p-rarity': 1 }, mins: { rarity: 37 } }), { ...D, round: true }],
    [profile({ interest: { '051': 3, 'p-pack': 3, '044': 2 }, mins: { pack: 8 } }), D],
    [profile({ interest: { '051': 3, 'p-pack': 3, '044': 2 }, mins: { pack: 8 } }), { ...D, all: true }],
    [profile({ ranks: { '044': 4, '032': 3, '029': 2 }, interest: { '058': 2 } }), D],
    // The same mod wanted in one profile and avoided in the other.
    [profile({ ranks: { '044': 2, '032': 4 }, interest: { '044': 3, '032': 1, '058': 1 } }), { ...D, all: true }],
  ];
  for (const [p, o] of profiles) {
    const findOnly = searchFor(appDefs, wantPart(p), o, tokens, 'en').text;
    const avoidOnly = searchFor(appDefs, avoidPart(p), o, tokens, 'en').text;
    for (const raw of copied) {
      const { v } = card(raw, p, o);
      const lines = shown(raw);
      check(gameShows(findOnly, lines) === !v.missing.length, `card × busca (procurar ${findOnly}): "${lines[0]}" falta [${v.missing.map((m) => m.id)}]`);
      const avoided = v.key.some((m) => m.id !== '000');
      check(gameShows(avoidOnly, lines) === !avoided, `card × busca (evitar ${avoidOnly}): "${lines[0]}"`);
    }
  }

  // Every mark counts, whatever the level it was saved with, and avoiding wins over wanting.
  const marks = profile({ ranks: { '048': 2, '047': 3, '057': 4, '049': 1 }, interest: { '057': 3, '058': 1, 'p-pack': 2 } });
  const used = searchFor(appDefs, marks, D, tokens, 'en');
  check([...used.avoidUsed].sort().join() === '047,048,057', `marcas: evitar devia ter 047, 048 e 057 (${used.avoidUsed})`);
  check([...used.wantUsed].sort().join() === '058,p-pack', `marcas: querer devia ter 058 e p-pack (${used.wantUsed})`);
  const markIs = { '048': 'avoid', '057': 'avoid', '049': '', '058': 'want', '026': '' };
  for (const [id, mark] of Object.entries(markIs)) check(markOf(marks, id) === mark, `marca de ${id}: devia ser "${mark}" e é "${markOf(marks, id)}"`);
  check(!searchFor(appDefs, profile({ ranks: { '000': 4, '048': 0 } }), D, tokens, 'en').text, 'modificador desconhecido não entra na busca');

  // Never "Good" when the danger cannot be seen: unidentified, or an avoided mod behind the closed eye.
  {
    const chains = copied.find((b) => /Temporal Chains/.test(b));
    check(!!chains, 'falta pedra com Temporal Chains nas cópias');
    const see = (p, raw = chains) => {
      const { v } = card(raw, p, D);
      return `${v.kind} ${v.key.length} ${v.hiddenAvoid}`;
    };
    const only = { '000': 0, ...Object.fromEntries(current.map((d) => [d.id, 0])) };
    const is = (got, want, what) => check(got === want, `${what}: devia ser "${want}" e é "${got}"`);
    is(see(profile({ ranks: { ...only, '048': 4 } })), 'low 1 0', 'mod evitado à vista');
    is(see(profile({ ranks: { ...only, '048': 4 }, hidden: { '048': true } })), 'hid 0 1', 'mod evitado e escondido');
    is(see(profile({ ranks: only, hidden: { '048': true } })), 'good 0 0', 'mod escondido que não é evitado');
    is(see(profile({ ranks: { ...only, '048': 1 }, hidden: { '048': true } })), 'good 0 0', 'mod fácil e escondido');
    is(see(profile({ ranks: { ...only, '048': 4 }, hidden: { '048': true }, interest: { '058': 3 } })), 'hid 0 1', 'escondido vence "falta o que você procura"');
    const other = card(chains, none, D).mp.ids.find((id) => id !== '048');
    check(!!other, 'a pedra devia ter um segundo mod');
    is(see(profile({ ranks: { ...only, '048': 4, [other]: 2 }, hidden: { '048': true } })), 'low 1 1', 'outro perigo à vista mantém o risco e conta o escondido');
    // The risk is how many mods to avoid it has, whatever rating an older version stored: 1 low, 2 medium, 3 or more high.
    const many = copied.find((b) => new Set(card(b, none, D).mp.ids).size >= 4);
    check(!!many, 'falta pedra com quatro mods nas cópias');
    const ids = [...new Set(card(many, none, D).mp.ids)];
    ['good', 'low', 'mid', 'high', 'high'].forEach((kind, n) => {
      for (const rank of [2, 3, 4]) {
        const ranks = { ...only, ...Object.fromEntries(ids.slice(0, n).map((id) => [id, rank])) };
        is(see(profile({ ranks }), many), `${kind} ${n} 0`, `${n} mods evitados com nota ${rank}`);
      }
    });
    const odd = chains.replace(/Players are periodically Cursed with Temporal Chains/, 'Players juggle while running');
    is(see(profile({ ranks: { ...only, '000': 3 } }), odd), 'low 1 0', 'modificador desconhecido conta como um');
    is(see(profile({ ranks: { ...only, '000': 3 }, hidden: { '000': true } }), odd), 'hid 0 1', 'modificador desconhecido e escondido');
    const unid = ['Item Class: Waystones', 'Rarity: Rare', 'Waystone (Tier 15)', '--------', 'Item Level: 81', '--------', 'Unidentified'].join('\n');
    is(see(none, unid), 'unid 0 0', 'não identificada');
    is(see(profile({ interest: { '058': 3, 'p-pack': 2 } }), unid), 'unid 0 0', 'não identificada não diz que falta algo');
    is(see(none, unid.replace('Rarity: Rare', 'Rarity: Normal').replace('\n--------\nUnidentified', '')), 'good 0 0', 'pedra normal continua boa');
  }

  // Starred properties always get a tile, first, even when the waystone has all five.
  const five = copied.find((b) => ['Item Rarity', 'Pack Size', 'Monster Rarity', 'Monster Effectiveness', 'Waystone Drop Chance'].every((l) => b.includes(l + ':')));
  const packStar = profile({ interest: { 'p-pack': 3, 'p-quantity': 3 }, mins: { pack: 20 } });
  check(!!five, 'falta pedra com as cinco propriedades');
  if (five) {
    const tiles = statTiles(card(five, packStar, D).mp, packStar);
    check(tiles[0]?.term === 'stat.pack' && tiles[0].ok === false && tiles.length === 4, `tiles: Pack Size devia vir primeiro e baixo (${JSON.stringify(tiles)})`);
    check(!tiles.some((t) => t.term === 'stat.quantity'), 'tiles: Item Quantity (antigo) não devia aparecer');
  }
  if (noPack[0]) {
    const tiles = statTiles(card(noPack[0], packStar, D).mp, packStar);
    check(tiles[0]?.term === 'stat.pack' && tiles[0].value === '—' && tiles[0].ok === false, `tiles: Pack Size que falta devia aparecer com "—" (${JSON.stringify(tiles)})`);
  }

  // Avoiding every current mod keeps room for the starred properties.
  const heavy = profile({
    ranks: Object.fromEntries(current.map((d) => [d.id, 4])),
    interest: { 'p-rarity': 3, 'p-pack': 3, 'p-monsterRarity': 2, 'p-waystones': 2, 'p-effectiveness': 1 },
    mins: { rarity: 30, pack: 20, monsterRarity: 40, waystones: 100, effectiveness: 15 },
  });
  const hs = searchFor(appDefs, heavy, D, tokens, 'en');
  check(hs.text.length <= SEARCH_LIMIT && hs.wantUsed.length === 5 && hs.cut.every((id) => !id.startsWith('p-')), `limite de 250: os desejados deviam ficar (${hs.text.length}; cortados ${hs.cut})`);

  // Real wordings that are not on the copied waystones (trade site text).
  const stone = (lines) =>
    ['Item Class: Waystones', 'Rarity: Magic', 'Waystone (Tier 15)', '--------', 'Monster Level: 79', '--------', 'Item Level: 81', '--------', '{ Suffix Modifier "of Test" (Tier: 1) }', ...lines, '--------', 'Corrupted'].join('\n');
  const reads = (lines, id) => {
    const { mp } = card(stone(lines), none, D);
    check(mp.ids.join() === id && !mp.unknown.length, `card: ${JSON.stringify(lines)} devia ser ${id} (lido: [${mp.ids}], desconhecido: [${mp.unknown}])`);
  };
  reads(['Players are Marked for Death for 10 seconds', 'after killing a Rare or Unique monster'], '316');
  reads(['3 additional Rare Monsters are spawned from Abysses', 'Area is overrun by the Abyssal', 'Area contains 2 additional Abysses'], '304');
  reads(['Area contains 2 additional Abysses'], '302');
  reads(['Area contains an additional Incubator Queen'], '306');
  reads(['Natural Rare Monsters in Area have 1 extra Abyssal Modifier'], '311');
  reads(['Monsters inflict 1 Grasping Vine on Hit'], '315');
  reads(['Área contém 3 Abismos adicionais'], '302');
  reads(['Área contém 1 Rainhas Incubadoras adicionais'], '306');
  reads(['Fossos Abissais na área sempre têm recompensas'], '310');
  reads(['Monstros infligem 1 Vinhas Constringentes ao atingir'], '315');
  const cycling = card(stone(['Players and their Minions deal no damage for 3 out of every 10 seconds']), none, D).mp.mods[0];
  check(cycling.id === '313' && cycling.value === '3/10', `card: 313 com os dois números (lido: ${cycling.value})`);
  reads(['Players have -20% more Cooldown Recovery Rate'], '057');
  reads(['Abysses in Map spawn 30% increased Monsters'], '303');
  reads(['Abyssal Monsters in Map have increased Difficulty and Reward for each closed Pit'], '309');
}

for (const id of ['302', '303', '304', '306', '309', '310', '311', '312', '313', '314', '315', '316', '317']) check(current.some((d) => d.id === id && d.ptPatterns?.length), `${id} sem texto em português`);

// 10. Portuguese client: the card translates to the trade site's English (only with the app's trade cache on this PC).
const tradeDir = process.env.APPDATA && path.join(process.env.APPDATA, 'guia-do-exilado', 'price-data');
if (tradeDir && fs.existsSync(path.join(tradeDir, 'trade-data-pt.json'))) {
  const LANG = await import('../renderer/src/parser/item-lang.ts');
  const tradePt = JSON.parse(fs.readFileSync(path.join(tradeDir, 'trade-data-pt.json'), 'utf8'));
  const tradeEn = JSON.parse(fs.readFileSync(path.join(tradeDir, 'trade-data-en.json'), 'utf8'));
  const names = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/names-pt.json'), 'utf8'));
  const dicts = {
    ...LANG.buildDicts(names, LANG.buildStatMap(tradePt.stats, tradeEn.stats), LANG.buildNameMap(tradeEn.items, tradePt.items, tradeEn.static, tradePt.static)),
    byId: LANG.buildStatTexts(tradePt.stats, tradeEn.stats),
  };
  const none = { rank: () => 0, hidden: () => false, interest: () => 0, mins: {}, label: (id) => id };
  const fillPt = (p, n) => p.replace(/#%?/g, (m) => (m.endsWith('%') ? `${n}%` : String(n)));
  let tried = 0;
  for (const d of current.filter((x) => x.ptPatterns?.length)) {
    const body = d.ptPatterns[0].map((p) => fillPt(p, 20));
    const raw = ['Classe do Item: Pedras-guia', 'Raridade: Mágico', 'Pedra-guia (Nível 15)', '--------', 'Nível dos Monstros: 79', '--------', 'Nível do Item: 81', '--------', '{ Modificador Sufixo "x" (Nível: 1) }', ...body, '--------', 'Corrompido'].join('\n');
    const mp = rateMap(parseItem(LANG.translateItemText(raw, dicts)), appDefs, none, false);
    tried++;
    check(mp.ids.join() === d.id && !mp.unknown.length, `card PT: ${d.id} lido como [${mp.ids}], desconhecido [${mp.unknown}]`);
  }
  console.log(`card em português: ${tried} mods conferidos`);

  // 11. Real waystones copied on the Portuguese client (21/12/2026): the stash search lights exactly what the card reads.
  // The client sends some lines in English ("Monsters have 28% chance to Poison on Hit") and writes "Efetividade dos Monstros".
  const realPt = fs
    .readFileSync(path.join(root, 'scripts/fixtures/itens-pt-21-12.txt'), 'utf8')
    .replace(/\r/g, '')
    .split(/^=====$/m)
    .map((b) => b.trim())
    .filter((b) => b.includes('Classe do Item: Pedras-guia'));
  check(realPt.length >= 4, `poucas pedras-guia em português (${realPt.length})`);
  const tokensPt = buildMapTokens(defs, 'pt');
  const shownPt = (b) =>
    b
      .split('\n')
      .filter((l) => l && l !== '--------' && !/^(Classe do Item|Raridade):/.test(l) && !l.startsWith('{'))
      .map((l) => l.replace(/ \(augmented\)/g, '').replace(/(\d+)\([^)]*\)/g, '$1'));
  const PROP_EN = { rarity: 'Item Rarity', pack: 'Monster Pack Size', monsterRarity: 'Monster Rarity', waystones: 'Waystone Drop Chance', effectiveness: 'Monster Effectiveness' };
  for (const raw of realPt) {
    const lines = shownPt(raw);
    const item = parseItem(LANG.translateItemText(raw, dicts));
    const ids = new Set(rateMap(item, appDefs, none, false).mods.map((m) => m.id));
    for (const id of ids) check(tokensPt.has(id), `PT real ${lines[0]}: mod ${id} sem busca`);
    for (const [id, tok] of tokensPt) {
      const hit = lines.filter((l) => new RegExp(tok, 'i').test(l));
      check(ids.has(id) === hit.length > 0, `PT real ${lines[0]}: ${id} ("${tok}") card=${ids.has(id)} busca=${JSON.stringify(hit)}`);
    }
    for (const p of MAP_PROPS.filter((x) => PROP_EN[x.key])) {
      const v = item.properties.find((x) => x.label === PROP_EN[p.key]);
      const want = v ? parseInt(v.value.replace(/[^\d-]/g, ''), 10) : 0;
      for (const min of [1, want, want + 1]) {
        if (min < 1) continue;
        const hit = lines.some((l) => new RegExp(p.ptPrefix + atLeastNum(min) + '%', 'i').test(l));
        check(hit === want >= min, `PT real ${lines[0]}: mínimo ${p.key} ${min} (tem ${want}) busca=${hit}`);
      }
    }
  }
  // Same profiles as part 9, now with the Portuguese search: the card agrees with what the search shows.
  const profilePt = (mi) => ({
    rank: (id) => (id.startsWith('p-') ? 0 : (mi.ranks?.[id] ?? MAP_MOD_DEFAULT_RANKS[id] ?? 0)),
    hidden: () => false,
    interest: (id) => mi.interest?.[id] ?? 0,
    mins: mi.mins ?? {},
    label: (id) => id,
  });
  const authorPt = profilePt({ ranks: { '048': 4, '033': 2, '047': 2, '050': 2, '000': 2, 'p-rarity': 1 }, interest: { 'p-pack': 1, 'p-quantity': 3 } });
  const profilesPt = [
    [authorPt, DEFAULT_SEARCH_PREFS],
    [authorPt, { ...DEFAULT_SEARCH_PREFS, all: true }],
    [profilePt({ interest: { 'p-rarity': 3, 'p-monsterRarity': 2, 'p-effectiveness': 2 }, mins: { rarity: 30, effectiveness: 13 } }), { ...DEFAULT_SEARCH_PREFS, all: true }],
    [profilePt({ interest: { '037': 2, 'p-waystones': 1 }, mins: { waystones: 100 } }), DEFAULT_SEARCH_PREFS],
    [profilePt({ ranks: { '037': 4, '058': 3 } }), DEFAULT_SEARCH_PREFS],
  ];
  for (const [p, o] of profilesPt) {
    const findOnly = searchFor(appDefs, wantPart(p), o, tokensPt, 'pt').text;
    const avoidOnly = searchFor(appDefs, avoidPart(p), o, tokensPt, 'pt').text;
    for (const raw of realPt) {
      const lines = shownPt(raw);
      const mp = rateMap(parseItem(LANG.translateItemText(raw, dicts)), appDefs, p, o.round);
      const v = mapVerdict(mp, p, o, searchFor(appDefs, p, o, tokensPt, 'pt'));
      check(gameShows(findOnly, lines) === !v.missing.length, `PT real card × busca (procurar ${findOnly}): "${lines[0]}" falta [${v.missing.map((m) => m.id)}]`);
      const avoided = v.key.some((m) => m.id !== '000');
      check(gameShows(avoidOnly, lines) === !avoided, `PT real card × busca (evitar ${avoidOnly}): "${lines[0]}"`);
      // The author's case: no Pack Size on these, so the card says it is missing.
      if (p === authorPt && !o.all && !v.key.length && !/^Tamanho de Grupos de Monstros:/m.test(raw)) check(v.kind === 'miss' && v.missing.map((m) => m.id).join() === 'p-pack', `PT real caso do autor: "${lines[0]}" (${v.kind}, ${v.missing.map((m) => m.id)})`);
    }
  }
  console.log(`pedras-guia reais em português: ${realPt.length}`);
} else {
  console.log('(sem a lista do trade em português neste PC: conferência do card PT pulada)');
}

console.log(`${checked - errors}/${checked} conferências da busca de mapas passaram.`);
if (errors) process.exit(1);
