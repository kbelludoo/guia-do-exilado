// Usage: npm run test:regex
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { statLines, modTokens, numberAtLeast, hasMin } = await import('../renderer/src/web/stash-search/mod-regex.ts');
const { BASE_CLASS_IDS } = await import('../renderer/src/web/stash-search/base-classes.ts');

const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, 'renderer', 'public', 'data', 'regex');
let errors = 0;
let checked = 0;
const fail = (msg) => {
  if (++errors <= 30) console.log('ERRO: ' + msg);
};

for (const n of [1, 5, 9, 10, 45, 99, 100, 105, 199, 250, 999, 1000]) {
  const rx = new RegExp(`^${numberAtLeast(n)}$`);
  for (let v = 0; v <= 2500; v++) if (rx.test(String(v)) !== v >= n) fail(`numberAtLeast(${n}) errou em ${v}`);
}

const sample = (line, n) => line.replace(/#/g, String(n));

const allBases = fs.readdirSync(dir).flatMap((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).bases.map((b) => ({ file, ...b })));

for (const file of fs.readdirSync(dir)) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const lines = statLines(data);
  for (const lang of ['en', 'pt']) {
    const tokens = modTokens(data, lang);
    const of = (l) => (lang === 'pt' ? l.pt : l.en);
    for (const l of lines) {
      const term = tokens.term(l.key);
      if (!term) {
        fail(`${file} ${lang}: sem token para "${of(l)}"`);
        continue;
      }
      const rx = new RegExp(term, 'i');
      checked++;
      if (!rx.test(sample(of(l), 7))) fail(`${file} ${lang}: "${term}" não acha "${of(l)}"`);
      const own = [of(l), ...l.alt.map((a) => a[lang])].map((o) => o.toLowerCase());
      for (const a of l.alt) if (!rx.test(sample(a[lang], 1))) fail(`${file} ${lang}: "${term}" não acha o singular "${a[lang]}"`);
      for (const o of [...lines.map(of), ...lines.flatMap((x) => x.alt.map((a) => a[lang])), ...data.extra[lang]]) {
        if (!own.includes(o.toLowerCase()) && rx.test(sample(o, 7))) fail(`${file} ${lang}: "${term}" de "${of(l)}" também acha "${o}"`);
      }
      if (l.dec) {
        if (!rx.test(sample(of(l), 7.86))) fail(`${file} ${lang}: "${term}" não acha o decimal de "${of(l)}"`);
        if (hasMin(l)) {
          const min = new RegExp(tokens.term(l.key, 6), 'i');
          if (!min.test(sample(of(l), 6.5)) || !min.test(sample(of(l), 18.4))) fail(`${file} ${lang}: mínimo não acha decimal em "${of(l)}" (${min.source})`);
          if (min.test(sample(of(l), 5.86))) fail(`${file} ${lang}: mínimo conta a casa decimal em "${of(l)}" (${min.source})`);
        }
      }
      if (hasMin(l)) {
        const min = new RegExp(tokens.term(l.key, 45), 'i');
        if (!min.test(sample(of(l), 45)) || !min.test(sample(of(l), 120))) fail(`${file} ${lang}: mínimo não acha "${of(l)}" (${min.source})`);
        if (min.test(sample(of(l), 12))) fail(`${file} ${lang}: mínimo aceita valor menor em "${of(l)}" (${min.source})`);
      }
    }
    for (const b of data.bases) {
      const name = lang === 'pt' ? b.pt : b.en;
      const term = tokens.base(b.en);
      if (!new RegExp(term, 'i').test(name)) fail(`${file} ${lang}: base "${term}" não acha "${name}"`);
      if (data.word) {
        const hit = allBases.find((o) => o.file !== file && new RegExp(term, 'i').test(o[lang]));
        if (hit) fail(`${file} ${lang}: base "${term}" também acha "${hit[lang]}"`);
      }
    }
  }
}

// Quality words of a name ("Exceptional Sapphire", "Safira Excepcional") never light up a modifier or another base.
const QUALITY = { en: (n) => [`Exceptional ${n}`, `Superior ${n}`], pt: (n) => [`${n} Excepcional`, `${n} Superior`] };
for (const id of BASE_CLASS_IDS) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
  for (const lang of ['en', 'pt']) {
    const tokens = modTokens(data, lang);
    const named = data.bases.map((b) => ({ b, names: QUALITY[lang](b[lang]) }));
    for (const l of statLines(data)) {
      const rx = new RegExp(tokens.term(l.key), 'i');
      const hit = named.find((x) => x.names.some((n) => rx.test(n)));
      if (hit) fail(`${id} ${lang}: "${rx.source}" de "${l[lang]}" acende o nome "${hit.names.find((n) => rx.test(n))}"`);
    }
    for (const b of data.bases) {
      const rx = new RegExp(tokens.base(b.en), 'i');
      for (const x of named) {
        const same = x.b[lang] === b[lang];
        for (const n of x.names) if (rx.test(n) !== same) fail(`${id} ${lang}: base "${rx.source}" de "${b[lang]}" ${same ? 'não acha' : 'acende'} "${n}"`);
      }
    }
  }
}

// Lines from runes and alloys, seen on real items.
for (const [id, key, line] of [
  ['helmets', '+# to maximum Life', 'Regenerate 0.35% of maximum Life per second'],
  ['staves', '#% chance when you gain a Power Charge to gain an additional Power Charge', "38% chance to gain Nature's Archon when your Plants Overgrow"],
]) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
  const term = modTokens(data, 'en').term(key);
  if (!term || new RegExp(term, 'i').test(line)) fail(`${id}: "${term}" de "${key}" acende "${line}"`);
}

// Real texts the lists must have (jewels and charms copied from the game).
for (const [id, lang, line] of [
  ['charms', 'pt', 'Cargas máximas aumentadas em #%'],
  ['charms', 'en', '#% increased maximum Charges'],
  ['lflasks', 'en', '#% increased maximum Charges'],
  ['mflasks', 'pt', 'Cargas máximas aumentadas em #%'],
  ['jewels', 'en', '#% increased Damage with Daggers'],
  ['jewels', 'en', 'Fragment Skills deal #% increased Damage'],
  ['jewels', 'en', 'You can apply +# Maximum Impales on targets'],
  ['jewels', 'en', 'Add #% of maximum Energy Shield to your Ailment Threshold'],
  ['jewels', 'en', 'Notable Passive Skills in Radius also grant #% increased Magnitude of Poison you inflict'],
  ['jewels', 'en', 'Small Passive Skills in Radius also grant #% increased Elemental Ailment Threshold'],
]) {
  const data = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
  if (!statLines(data).some((l) => l[lang] === line && !l.old)) fail(`${id}: falta "${line}"`);
}

const { buildVendorRegex, VENDOR_CLASSES, VENDOR_GROUPS } = await import('../renderer/src/web/stash-search/vendor-regex.ts');
const { recoverVendorSel } = await import('../renderer/src/web/stash-search/vendor-regex-recover.ts');
const allClasses = VENDOR_CLASSES.flatMap((g) => g.options.map((o) => o.id));
const allOptions = VENDOR_GROUPS.flatMap((g) => g.options.map((o) => `${g.id}:${o.id}`));
let seed = 7;
const rand = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
const pick = (list, k) => [...new Set(Array.from({ length: k }, () => list[rand(list.length)]))];
const roundTrip = (sel, lang) => {
  const text = buildVendorRegex({ ...sel, classes: new Set(sel.classes), options: new Set(sel.options), lang }).text;
  if (!text) return;
  checked++;
  const back = recoverVendorSel(text);
  const again = back && buildVendorRegex({ ...back, classes: new Set(back.classes), options: new Set(back.options), lang }).text;
  if (again !== text) fail(`vendor ${lang}: não voltou para as escolhas: ${text}`);
};
const base = { classes: [], options: [], modMode: 'any', moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0 };
for (const lang of ['en', 'pt']) {
  for (const c of allClasses) roundTrip({ ...base, classes: [c] }, lang);
  for (const o of allOptions) for (const modMode of ['any', 'all']) roundTrip({ ...base, options: [o], modMode }, lang);
  for (let i = 0; i < 1500; i++)
    roundTrip(
      {
        classes: pick(allClasses, rand(4)),
        options: pick(allOptions, rand(7)),
        modMode: rand(2) ? 'all' : 'any',
        moveSpeed: rand(3) ? 0 : 1 + rand(99),
        minItemLevel: rand(3) ? 0 : 1 + rand(99),
        maxReqLevel: rand(3) ? 0 : 1 + rand(99),
      },
      lang,
    );
}
for (const text of ['', 'abc', '"foo"', '"s: da" extra', '"s: da" "foo|y: r"']) if (recoverVendorSel(text)) fail(`vendor: "${text}" não devia virar escolhas do Criar`);

const { buildMapTokens } = await import('../renderer/src/web/map-check/map-regex.ts');
const mapDefs = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'renderer', 'public', 'data', 'map-mods.json'), 'utf8')).mods;
const ptTokens = buildMapTokens(mapDefs, 'pt');
for (const d of mapDefs.filter((m) => m.ptPatterns?.length)) {
  checked++;
  const tok = ptTokens.get(d.id);
  if (!tok) fail(`waystone pt: mod ${d.id} sem busca`);
  else if (!d.ptPatterns.every((v) => v.some((l) => new RegExp(tok).test(l.toLowerCase())))) fail(`waystone pt: "${tok}" não acha o mod ${d.id}`);
  else {
    // A mod whose lines all show up inside a bigger mod may light that one too.
    const inside = (o) => d.ptPatterns.flat().every((l) => (o.ptPatterns ?? []).flat().includes(l));
    const other = mapDefs.find((o) => o.id !== d.id && !inside(o) && (o.ptPatterns ?? []).flat().some((l) => new RegExp(tok).test(l.toLowerCase().replace(/#/g, ' '))));
    if (other) fail(`waystone pt: "${tok}" (mod ${d.id}) também acha o mod ${other.id}`);
  }
}

// Real item lines (copied in game) that every token of the class must leave alone: class, requirements, properties, footers, names.
const load = (id) => JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'));
const notHit = (id, lang, lines, label) => {
  const data = load(id);
  const tokens = modTokens(data, lang);
  for (const l of statLines(data)) {
    const term = tokens.term(l.key);
    for (const line of lines) {
      checked++;
      if (term && new RegExp(term, 'i').test(line)) fail(`${label} ${lang}: "${term}" de "${lang === 'pt' ? l.pt : l.en}" acha "${line}"`);
    }
  }
};
notHit('relic', 'en', ['Item Class: Relics', 'Place this item on the Relic Altar at the start of the Trial of the Sekhemas', "Picklock's Coffer Relic of Excellence", 'Hasted Seal Relic of the Fountain', 'Principled Tapestry Relic', 'Honourable Urn Relic of Flowing', 'Usurper\'s Tapestry Relic of Justification'], 'relíquia');
notHit('relic', 'pt', ['Classe do Item: Relíquias', 'Coloque este item no Altar de Relíquias no início da Provação das Sekhemas', 'Relíquia: Tapeçaria do Usurpador da Justificação', 'Relíquia: Arca Reforja da Honra', 'Relíquia: Arca Fortificada do Rumo', 'Relíquia: Selo da Sekhema', 'Relíquia: Ânfora Venerável'], 'relíquia');
const weaponLines = {
  en: ['Requires: Level 36, 39 Dex, 29 Int', 'Requires: Level 18, 111 Str', 'Requires: Level 60, 120 (unmet) Str, 80 (augmented) Dex, 40 Int', 'Requires: 101 Strength', 'Physical Damage: 35-92 (augmented)', 'Elemental Damage: 9-26 (fire), 3-40 (lightning)', 'Fire Damage: 9-26 (fire)', 'Critical Hit Chance: 5.00%', 'Attacks per Second: 1.80', 'Item Class: Two Hand Maces'],
  pt: ['Requer: Nível 44, 141 For', 'Requer: Nível 40, 50 For, 30 Des', 'Requer: Nível 12, 149 Int', 'Dano Físico: 35-92 (augmented)', 'Dano Elemental: 9-26 (fire), 3-40 (lightning)', 'Chance de Golpe Crítico: 5.00%', 'Ataques por Segundo: 1.13', 'Classe do Item: Maças de Duas Mãos'],
};
for (const id of ['maces2', 'swords2', 'bows', 'daggers', 'quarterstaves'].filter((x) => fs.existsSync(path.join(dir, `${x}.json`))))
  for (const lang of ['en', 'pt']) notHit(id, lang, weaponLines[lang], `arma ${id}`);
for (const id of ['helmets', 'gloves', 'boots', 'body', 'rings', 'amulets'])
  notHit(id, 'en', ['Requires: Level 45, 52 Str', 'Requires: Level 45, 52 Dex, 40 Int', 'Item Class: Rings', 'Carrion Slicer', 'Dread Collar', 'Blight Dash', 'Mind Grasp', 'Golem Mantle', 'Dusk Flight', 'Viper Coil', 'Empyrean Brow', 'Hate Clasp'], `equipamento ${id}`);
// Desecrated mods copied from the game: not on the lists, so no other search may light them up.
notHit('daggers', 'en', ['Shades have 24% increased maximum Life', '60% increased damage with Shades'], 'mod profanado');
notHit('bows', 'en', ['+4.88% to Critical Hit Chance'], 'crítico da arma');
notHit('rings', 'en', ['+10 to Dexterity and Intelligence'], 'mod duplo');
notHit('charms', 'en', ['Used when you become Poisoned', 'Used automatically when condition is met. Can only hold charges while in belt. Refill at Wells or by killing monsters.'], 'patuá');
notHit('tablet', 'en', ['Void Abyss', 'Interdimensional Provocation', 'Celestial Emblem', 'Mythical Edict', 'Delirium Tablet of Madness', 'Crystallised Essence Tablet'], 'tábua');
notHit('tablet', 'pt', ['Abismo Tocado pelo Vazio', 'Abismo Interdimensional', 'EncargoLegendário'], 'tábua');

// The price note of an item for sale: no token of any class may light it up.
const priceNotes = (label) => ['divine', 'exalted', 'chaos', 'alch', 'vaal', 'transmute', 'artificers', 'whetstone', 'scrap', 'greater-exalted-orb', 'lesser-jewellers-orb'].flatMap((c) => [`${label}: ~b/o 5 ${c}`, `${label}: ~price 5 ${c}`]);
for (const id of fs.readdirSync(dir).map((f) => path.basename(f, '.json'))) {
  notHit(id, 'en', priceNotes('Note'), `preço em ${id}`);
  notHit(id, 'pt', priceNotes('Nota'), `preço em ${id}`);
}

// Real items copied on the Portuguese client (21/12/2026): each token lights only lines of its own stat, and every one of them.
// The rare name line is left out: the Portuguese words of rare names are not known yet.
{
  const real = fs
    .readFileSync(path.join(import.meta.dirname, 'fixtures', 'itens-pt-21-12.txt'), 'utf8')
    .replace(/\r/g, '')
    .split(/^=====$/m)
    .map((b) => b.trim().split('\n'));
  const files = fs.readdirSync(dir).map((f) => ({ f, data: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }));
  const escPt = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const formRx = (t) => new RegExp('^' + escPt(t).replace(/\\\+#|#/g, '[-+]?\\d+(?:\\.\\d+)?') + '$', 'i');
  let items = 0;
  for (const raw of real) {
    const rare = raw[1] === 'Raridade: Raro';
    const hits = files.filter(({ data }) => data.bases.some((b) => b.pt === raw[3] || (!rare && raw[2].includes(b.pt))));
    if (!hits.length || /Único/.test(raw[1])) continue;
    items++;
    const lines = raw
      .filter((l, i) => l !== '--------' && !l.startsWith('{') && !(rare && i === 2))
      .map((l) => l.replace(/ㅤ/g, '').replace(/ \((augmented|rune|fire|cold|lightning|chaos|unmet)\)/g, '').replace(/(\d+)\([^)]*\)/g, '$1'));
    for (const { f, data } of hits) {
      const tokens = modTokens(data, 'pt');
      for (const l of statLines(data)) {
        const term = tokens.term(l.key);
        if (!term) continue;
        const rx = new RegExp(term, 'i');
        const own = [l.pt, ...l.alt.map((a) => a.pt)].map(formRx);
        for (const line of lines) {
          checked++;
          const mine = own.some((o) => o.test(line));
          if (rx.test(line) !== mine) fail(`${f} pt real "${raw[2]}": "${term}" de "${l.pt}" ${mine ? 'não acha' : 'acha'} "${line}"`);
        }
      }
    }
  }
  if (items < 5) fail(`poucos itens reais em português para o regex (${items})`);
}

// Bases: the chosen one only, not the Runeforged/Runemastered one nor a name that holds it.
const baseCases = [
  ['gloves', 'en', 'Stocky Mitts', ['Stocky Mitts', 'Burnished Stocky Mitts of the Lynx'], ['Runeforged Stocky Mitts', 'Runemastered Stocky Mitts', 'Burnished Runeforged Stocky Mitts']],
  ['flails', 'en', 'Ring Flail', ['Ring Flail'], ['Tearing Flail']],
  ['rings', 'en', 'Dusk Ring', ['Dusk Ring'], ['Dusk Flight']],
];
for (const [id, lang, en, yes, no] of baseCases) {
  const data = load(id);
  if (!data.bases.some((b) => b.en === en)) continue;
  const rx = new RegExp(modTokens(data, lang).base(en), 'i');
  for (const l of yes) if ((checked++, !rx.test(l))) fail(`base ${en}: "${rx.source}" não acha "${l}"`);
  for (const l of no) if ((checked++, rx.test(l))) fail(`base ${en}: "${rx.source}" também acha "${l}"`);
}
{
  const data = load('gloves');
  const b = data.bases.find((x) => x.en === 'Stocky Mitts');
  const holder = data.bases.find((x) => x.en === 'Runeforged Stocky Mitts');
  if (b && holder) {
    const rx = new RegExp(modTokens(data, 'pt').base(b.en), 'i');
    checked++;
    if (!rx.test(b.pt) || rx.test(holder.pt)) fail(`base pt ${b.pt}: "${rx.source}" (não pode achar "${holder.pt}")`);
  }
}
for (const id of ['rings', 'foci', 'crossbows']) {
  const names = load(id).bases.map((b) => b.en);
  for (const bad of ['Ring', "Atmohua's Soul Core of Retreat", 'Ancient Rune of Detonation']) if ((checked++, names.includes(bad))) fail(`${id}: "${bad}" não é base`);
}

// Values with a decimal: a minimum must not count the digits after the point (4.91 is under 5).
{
  const data = load('tablet');
  const key = 'Favours Rerolled at Ritual Altars in Map have #% chance to cost no Tribute';
  const min = new RegExp(modTokens(data, 'en').term(key, 5), 'i');
  checked++;
  if (min.test('Favours Rerolled at Ritual Altars in Map have 4.91% chance to cost no Tribute') || !min.test('Favours Rerolled at Ritual Altars in Map have 5.2% chance to cost no Tribute')) fail(`tábua decimal: "${min.source}"`);
  const singular = new RegExp(modTokens(data, 'en').term('Ritual Altars in Map allow rerolling Favours # additional times'), 'i');
  checked++;
  if (!singular.test('Ritual Altars in Map allow rerolling Favours an additional time')) fail(`tábua singular: "${singular.source}"`);
}
// With 1 the game writes the singular, and a unique tablet shows its story text.
{
  const tokens = modTokens(load('tablet'), 'pt');
  const rx = (key) => new RegExp(tokens.term(key), 'i');
  const cases = [
    ['Map has #% increased chance to contain Shrines', ['Mapa tem uma chance de conter altares aumentada em 40%'], ['Mapa tem 1 modificador aleatório adicional']],
    ['Map has # additional random Modifiers', ['Mapa tem 1 modificador aleatório adicional'], []],
    ['Expeditions contain # Vaal Relics in Map', ['Expedições contêm 1 Relíquia Vaal no mapa', 'Expedições contêm 2 Relíquias Vaal no mapa'], []],
    ['Expeditions contain # buried Strongboxes in Map', ['Expedições contêm 1 caixa-forte enterrada no mapa', 'Expedições contêm 2 caixas-forte enterradas no mapa'], []],
    ['Monsters Sacrificed at Ritual Altars in Map grant #% increased Tribute', [], ['Uma instrução simples que purificará uma região inteira,']],
    ['Map Bosses grant #% increased Experience', [], ['este mundo, moldá-lo como bem entendessem. Meu povo tinha a mesma ambição..."']],
    ['Wombgifts have #% chance to drop one Level higher in Map', [], ['O poço sempre esteve lá.']],
    ['Unstable Breaches in Map spawn # additional Rare Monsters when Stabilised', ['Fendas Instáveis no mapa geram 1 monstro raro adicional quando estabilizadas'], ['Por um breve e glorioso período, os Precursores puderam']],
  ];
  for (const [key, finds, misses] of cases) {
    for (const l of finds) if ((checked++, !rx(key).test(l))) fail(`tábua pt: "${rx(key).source}" não acha "${l}"`);
    for (const l of misses) if ((checked++, rx(key).test(l))) fail(`tábua pt: "${rx(key).source}" acende "${l}"`);
  }
}
// Portuguese wordings not confirmed in game: the token must find both.
{
  const tokens = modTokens(load('relic'), 'pt');
  const forms = [
    ['Gain # Sacred Water when you complete a Room', ['Ganha 5 Água(s) Sagrada(s) ao completar uma sala', 'Ganha 5 Águas Sagradas ao completar uma sala', 'Ganha 1 Água Sagrada ao completar uma sala']],
    ['+# metres to Dodge Roll distance', ['+0.3 m de alcance da cambalhota evasiva', '+0.3 metros de alcance da cambalhota evasiva']],
  ];
  for (const [key, lines] of forms) {
    const rx = new RegExp(tokens.term(key), 'i');
    for (const l of lines) if ((checked++, !rx.test(l))) fail(`relíquia pt: "${rx.source}" não acha "${l}"`);
  }
}

console.log(errors ? `${errors} erro(s) em ${checked} buscas` : `Tudo certo: ${checked} buscas conferidas.`);
process.exit(errors ? 1 : 0);
