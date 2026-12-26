// Usage: node dataParser/import-poe2db-regex.mjs [id ...]   (--avoid: only refresh the lines to avoid, from the Craft data)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POERE_CLASSES, classData, supplement } from './regex-poere.mjs';

const root = path.resolve(import.meta.dirname, '..');
const cacheDir = path.join(import.meta.dirname, '.cache-poe2db');
const outDir = path.join(root, 'renderer', 'public', 'data', 'regex');
const UA = 'Mozilla/5.0 (compatible; guia-do-exilado-import; +https://github.com/zahduk/guia-do-exilado)';

const ATTRS = ['str', 'dex', 'int', 'str_dex', 'str_int', 'dex_int'];
const variants = (slug, attrs) => attrs.map((a) => [a, `${slug}_${a}`]);
const single = (slug) => [['', slug]];

const WORD = { tablet: { en: 'tab', pt: 'bua' }, relic: { en: 'rel', pt: 'quia' } };

// Rare tablet names come from the game Words table: "<first> <second>"; Portuguese is second + first, the space comes with the word.
const TABLET_NAMES = {
  en: {
    first: ['Void', 'Voidtouched', 'Interdimensional', 'Celestial', 'Cosmic', 'Planar', 'Otherworldly', 'Transcendental', 'Mythic', 'Eerie', 'Ancient', 'Cyclopean', 'Godless', 'Empyrean', 'Phoenix', 'Legendary', 'Mythical'],
    second: ['Abyss', 'Apex', 'Secrets', 'Anthem', 'Emblem', 'League', 'Salvation', 'Writ', 'Summons', 'Mandate', 'Myth', 'Rite', 'Challenge', 'Provocation', 'Instigation', 'Incitement', 'Invocation', 'Liturgy', 'Inscription', 'Command', 'Edict', 'Commandment', 'Decree', 'Directive', 'Injunction', 'Precept', 'Dictate', 'Law', 'Judgment', 'Project', 'Design', 'Terraform'],
  },
  pt: {
    first: ['Vazio', ' Vazia', ' Vazio', ' Vazios', ' Vazias', 'Tocado pelo Vazio', 'Tocada pelo Vazio', 'Tocados pelo Vazio', 'Tocadas pelo Vazio', 'Interdimensional', 'Interdimencional', 'Interdimencionais', 'Celestial', 'Celestiais', 'Cósmico', 'Cósmica', 'Cósmicos', 'Cósmicas', 'Planar', 'Planares', 'Sobrenatural', 'Sobrenaturais', 'Transcendental', 'Transcendentais', 'Mítico', 'Mítica', 'Míticos', 'Míticas', 'Sinistro', 'Antigo', ' Antiga', ' Antigo', ' Antigos', ' Antigas', 'Ciclópico', ' Ciclópica', ' Ciclópico', ' Ciclópicos', ' Ciclópicas', 'Ímpio', ' Ímpia', ' Ímpio', ' Ímpios', ' Ímpias', 'Empyreano', 'Empyreana', 'Empyreanos', 'Empyreanas', 'Fênix', 'Legendário', 'Legendária', 'Legendários', 'Legendárias', 'Místico', 'Mística', 'Místicos', 'Místicas'],
    second: ['Abismo', 'Ápice', 'Segredos', 'Hino', 'Emblema', 'Liga', 'Salvação', 'Mandamento', 'Invocações', 'Encargo', 'Mito', 'Ritual', 'Desafio', 'Provocação', 'Instigação', 'Incitação', 'Invocação', 'Liturgia', 'Inscrição', 'Comando', 'Edito', 'Decreto', 'Diretriz', 'Injunção', 'Preceito', 'Ditame', 'Lei', 'Julgamento', 'Projeto', 'Desígnio', 'Terraforma'],
  },
};
// Lines tablets show that are not on poe2db (common lines, mods no longer rollable that old tablets may carry, unique tablets).
const TABLET_EXTRA = {
  en: [
    'Item Class: Tablet',
    'Rarity: Unique',
    '# use remaining',
    'Can be used in a personal Map Device to add modifiers to a Map.',
    '#% increased Expedition Explosive Placement Range in Map',
    '#% increased number of Rare Expedition Monsters in Map',
    'Abyssal Monsters in Map have increased Difficulty and Reward for each closed Pit',
    'Rare Monsters in Map have a #% Surpassing chance to have an additional Modifier',
    'Wraeclast Besieged',
    'Clear Skies',
    'Freedom of Faith',
    'The Grand Project',
    'Visions of Paradise',
    'Mastered Domain',
    'Season of the Hunt',
    'Cruel Hegemony',
    'Unforeseen Consequences',
    'Breach Hives in Map have # additional waves of Hiveborn Monsters',
    'Breach Hives in Map have an additional wave of Hiveborn Monsters',
    'Breaches in Map have #% reduced Pack Size',
    'Unstable Breaches in Map take # additional seconds to collapse after timer is filled',
    'Delirium Fog in your Maps never dissipates',
    'Delirium Fog in Map applies #% reduced Deliriousness to Players',
    'Favours at Ritual Altars in Area costs #% increased Tribute',
    'Can Reroll Favours at Ritual Altars in your Maps twice as many times',
    'Can only be applied to Precursor Tower Maps',
    'Completing the Tower makes all nearby Maps accessible',
    'If Map was not previously Irradiated, completing Map adds Irradiation instead',
    'Map also counts as a Water Map',
    'Map Bosses are Hunted by Azmeri Spirits',
    'Map Bosses have # additional Modifiers',
    'Map is overrun by the Abyssal',
    'The Well was naught.',
    'The Precursors dug too deep.',
    'The Well always had been.',
    'When darkness comes, we pray for light.',
    'When darkness is all that there is,',
    'we pray for death.',
  ],
  pt: [
    'Classe do Item: Tábua',
    'Raridade: Único',
    'Resta # utilização',
    'Pode ser usada em um Dispositivo de Mapas pessoal para adicionar modificadores em um mapa.',
    'Alcance de posicionamento do explosivo da Expedição aumentado em #%',
    'Quantidade de monstros raros da Expedição na área aumentada em #%',
    'Monstros abissais têm a dificuldade e a recompensa aumentadas para cada fosso fechado',
    'Monstros raros têm #% de chance superior de ter # modificador adicional',
    'Wraeclast Sitiada',
    'Céu Limpo',
    'Liberdade da Fé',
    'O Projeto Grandioso',
    'Visões do Paraíso',
    'Domínio Total',
    'Temporada de Caça',
    'Hegemonia Cruel',
    'Consequências Imprevistas',
    'Colmeias da Fenda no mapa têm # leva de monstros Nascidos da Colmeia adicional',
    'Fendas no mapa têm o tamanho dos grupos reduzido em #%',
    'Fendas Instáveis no mapa levam um segundo a mais para colapsar após o cronômetro ser completado',
    'A névoa de Delírio em seus mapas nunca se dissipa',
    'A névoa de Delírio no mapa aplica #% menos delírio aos jogadores',
    'Favores em Altares Ritualísticos na área têm um custo de tributo aumentado em #%',
    'Pode recriar favores em Altares Ritualísticos em seus mapas o dobro de vezes',
    'Pode ser aplicada apenas a Mapas de Torre Precursora',
    'Ao completar a torre, todos os mapas próximos ficam acessíveis',
    'Se o mapa não estava irradiado, completá-lo adiciona irradiação',
    'O mapa também conta como um mapa de água',
    'Chefes de mapa são perseguidos por Espíritos Azmeri',
    'Chefes de mapa têm # modificador adicional',
    'Mapa está infestado pelos abissais',
    'Uma instrução simples que purificará uma região inteira,',
    'tornando-a segura e gentil para viajantes cansados.',
    'O estalo do chicote,',
    'a ira do dízimo...',
    'a pressão da bota.',
    'Quando a escuridão chega, rogamos pela luz.',
    'Quando a escuridão é tudo que existe,',
    'rogamos pela morte.',
    'Por um breve e glorioso período, os Precursores puderam',
    'remodelar o mundo conforme desejassem.',
    'Escuridão e luz, e apenas matas entre lá e cá. Conforme',
    'a floresta desaparece, a caçada crepuscular se inicia.',
    '"Eu vejo um padrão nessas torres. Quem quer que fossem os Precursores, eles buscavam dominar',
    'este mundo, moldá-lo como bem entendessem. Meu povo tinha a mesma ambição..."',
    'O poço não era nada.',
    'Os precursores cavaram fundo demais.',
    'O poço sempre esteve lá.',
    '"Se tivessem concluído a rede de torres,',
    'o mundo poderia ter sido transformado..."',
    'Em sua loucura absoluta, Xesht espalha',
    'as hordas para causar dor e ruína.',
  ],
};
// poe2db shows the plural template; the game shows the singular (fixed at 1).
const TABLET_SINGULAR = {
  'Expeditions contain # Additional Bosses encased in ice in Map': { en: 'Expeditions contain # Additional Boss encased in ice in Map', pt: 'Expedições contêm # chefe encapsulado no gelo adicional no mapa' },
  'Map has # additional random Modifiers': { en: 'Map has # additional random Modifier', pt: 'Mapa tem # modificador aleatório adicional' },
};

// Singular the game shows at 1 while the range goes higher (the Portuguese one is not confirmed in game).
const TABLET_ALT = {
  'Ritual Altars in Map allow rerolling Favours # additional times': { en: 'Ritual Altars in Map allow rerolling Favours an additional time', pt: 'Altares ritualísticos no mapa permitem recriar favores mais uma vez' },
  'Unstable Breaches in Map spawn # additional Rare Monsters when Stabilised': { en: 'Unstable Breaches in Map spawn an additional Rare Monster when Stabilised', pt: 'Fendas Instáveis no mapa geram # monstro raro adicional quando estabilizadas' },
  'The first # unearthed Runic Monsters will be Rare Monsters in Map': { en: 'The first unearthed Runic Monster will be a Rare Monster in Map', pt: 'O primeiro monstro rúnico desenterrado será um monstro raro no mapa' },
  'Expeditions contain # Additional Verisium Sentries in Map': { en: 'Expeditions contain # Additional Verisium Sentry in Map', pt: 'Expedições contêm # Sentinela de Verísio adicional no mapa' },
  'Expeditions contain # buried Strongboxes in Map': { en: 'Expeditions contain # buried Strongbox in Map', pt: 'Expedições contêm # caixa-forte enterrada no mapa' },
  'Expeditions contain # Vaal Relics in Map': { en: 'Expeditions contain # Vaal Relic in Map', pt: 'Expedições contêm # Relíquia Vaal no mapa' },
};
// poe2db shows a whole range, the game rolls decimals ("4.91%").
const TABLET_DECIMAL = ['Favours Rerolled at Ritual Altars in Map have #% chance to cost no Tribute'];

export function fixTablet(data) {
  for (const m of data.mods) {
    const alt = TABLET_SINGULAR[m.en[0]];
    if (alt) {
      m.alt = [alt];
      m.max = 1;
    }
    if (TABLET_ALT[m.en[0]]) m.alt = [...(m.alt ?? []), TABLET_ALT[m.en[0]]];
    if (TABLET_DECIMAL.includes(m.en[0])) m.dec = [...new Set([...(m.dec ?? []), 0])];
  }
  for (const lang of ['en', 'pt']) data.extra[lang] = [...new Set([...data.extra[lang], ...TABLET_EXTRA[lang]])];
  data.names = TABLET_NAMES;
  return data;
}

// Words of rare equipment names ("Carrion Slicer"), from the game Words table; the Portuguese ones are not known yet.
const RARE_FIRST = [
  'Agony Apocalypse Armageddon Beast Behemoth Blight Blood Bramble Brimstone Brood Carrion Cataclysm Chimeric Corpse Corruption Damnation',
  'Death Demon Dire Dragon Dread Doom Dusk Eagle Empyrean Fate Foe Gale Ghoul Gloom Glyph Golem Grim Hate Havoc Honour Horror Hypnotic',
  'Kraken Loath Maelström Maelstrom Mind Miracle Morbid Oblivion Onslaught Pain Pandemonium Phoenix Plague Rage Rapture Rift Rune Skull',
  'Sol Soul Sorrow Spirit Storm Tempest Torment Vengeance Victory Viper Vortex Woe Wrath',
].flatMap((l) => l.split(' '));
const RARE_SECOND = [
  'Beads Braid Charm Choker Clasp Collar Idol Gorget Heart Locket Medallion Noose Pendant Rosary Scarab Talisman Torc',
  'Band Circle Coil Eye Finger Grasp Grip Gyre Hold Knot Knuckle Loop Nail Spiral Turn Twirl Whorl',
  'Bind Bond Buckle Cord Girdle Harness Lash Leash Lock Shackle Snare Strap Tether',
  'Carapace Cloak Coat Curtain Guardian Hide Jack Keep Mantle Pelt Salvation Sanctuary Shell Shelter Shroud Skin Suit Veil Ward Wrap',
  'Dash Goad Hoof League March Pace Road Slippers Sole Span Spark Spur Stride Track Trail Tread Urge',
  'Caress Claw Clutches Fingers Fist Hand Mitts Nails Palm Paw Talons Touch Vise',
  'Brow Corona Cowl Crest Crown Dome Glance Halo Horn Peak Star Visage Visor',
  'Aegis Badge Barrier Bastion Bulwark Duty Emblem Fend Guard Mark Refuge Rock Rook Tower Watch Wing',
  'Arrow Barb Bite Bolt Brand Dart Flight Hail Impaler Needle Quill Rod Shot Skewer Spear Spike Spire Stinger',
  'Bane Beak Butcher Edge Etcher Gnash Hunger Mangler Rend Roar Sever Slayer Song Spawn Splitter Sunder Thirst',
  'Batter Blast Blow Blunt Breaker Burst Crack Crusher Grinder Knell Ram Ruin Shatter Smasher Thresher Wreck',
  'Call Chant Cry Gnarl Spell Weaver Beam Branch Mast Pile Pillar Pole Post',
  'Fang Gutter Razor Saw Scalpel Scratch Slicer Spiker Hook Cut Wound',
  'Arch Barrage Breeze Fletch Guide Rain Reach Siege Strike Thunder Twine Volley Wind',
  'Bliss Delight Gaze Glimmer Glint Hope Joy Light Lustre Prize Gleam Facet',
  'Core Device Flame Gear Tool Vessel Lure Trap Spring',
].flatMap((l) => l.split(' '));
const RARE_NAMES = { en: { first: RARE_FIRST, second: RARE_SECOND }, pt: { first: [], second: [] } };

// The trade site's base list (saved by the app); a base it does not know is not offered. Missing file: every base stays.
const TRADE_DATA = process.env.TRADE_DATA || path.join(process.env.APPDATA ?? '', 'guia-do-exilado', 'price-data', 'trade-data-en.json');
const BASE_CATEGORIES = ['accessory', 'armour', 'weapon', 'jewel', 'flask', 'sanctum'];
// Bases only uniques use: the plain name sits inside most magic and rare names of the class.
const UNIQUE_ONLY = ['Ring'];
function tradeBases() {
  if (!fs.existsSync(TRADE_DATA)) {
    console.log(`WARN: ${TRADE_DATA} not found, bases are not checked against the trade site`);
    return null;
  }
  const items = JSON.parse(fs.readFileSync(TRADE_DATA, 'utf8')).items ?? [];
  return new Set(items.filter((c) => BASE_CATEGORIES.includes(c.id)).flatMap((c) => c.entries.filter((e) => !e.flags?.unique).map((e) => e.type)));
}
const TRADE_BASES = tradeBases();
const knownBase = (name) => !UNIQUE_ONLY.includes(name) && (!TRADE_BASES || TRADE_BASES.has(name));

// poe2db shows the plural template; the game (and the trade site) show the line at 1.
const EQUIP_SINGULAR = {
  'Warcries Empower # additional Attacks': { en: 'Warcries Empower an additional Attack', pt: 'Clamores fortalecem 1 ataque adicional' },
  'Grenade Skills have +# Cooldown Uses': { en: 'Grenade Skills have +# Cooldown Use', pt: 'Habilidades de granada têm +# uso de recarga' },
};

const decimals = (raw) => raw.flatMap((l, i) => (/\d\.\d/.test(l) ? [i] : []));

const SETS = {
  tablet: ['Abyss', 'Breach', 'Delirium', 'Expedition', 'Irradiated', 'Overseer', 'Ritual', 'Temple'].map((t) => [t.toLowerCase(), `${t}_Tablet`]),
  relic: ['Amphora', 'Coffer', 'Incense', 'Seal', 'Tapestry', 'Urn', 'Vase'].map((t) => [t.toLowerCase(), `${t}_Relic`]),
  helmets: variants('Helmets', ATTRS),
  body: variants('Body_Armours', ATTRS),
  gloves: variants('Gloves', ATTRS),
  boots: variants('Boots', ATTRS),
  // 1.0 split Shields into three classes (bases); the modifiers by attribute are still on the Tower_Shields_<attr> pages.
  shields: [['str', 'Tower_Shields', 'Tower_Shields_str'], ['str_dex', 'Targes', 'Tower_Shields_str_dex'], ['str_int', 'Crest_Shields', 'Tower_Shields_str_int']],
  bucklers: single('Bucklers'),
  foci: single('Foci'),
  quivers: single('Quivers'),
  wands: single('Wands'),
  sceptres: single('Sceptres'),
  swords1: single('One_Hand_Swords'),
  axes1: single('One_Hand_Axes'),
  maces1: single('One_Hand_Maces'),
  spears: single('Spears'),
  claws: single('Claws'),
  daggers: single('Daggers'),
  flails: single('Flails'),
  bows: single('Bows'),
  crossbows: single('Crossbows'),
  staves: single('Staves'),
  qstaves: single('Quarterstaves'),
  swords2: single('Two_Hand_Swords'),
  axes2: single('Two_Hand_Axes'),
  maces2: single('Two_Hand_Maces'),
  talismans: single('Talismans'),
  traps: single('Traps'),
  amulets: single('Amulets'),
  rings: single('Rings'),
  belts: single('Belts'),
  jewels: ['Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost_Ruby', 'Time-Lost_Emerald', 'Time-Lost_Sapphire', 'Time-Lost_Diamond'].map((slug) => ['', slug]),
};
// Each page is one base.
const ONE_BASE = ['tablet', 'relic', 'jewels'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(lang, slug) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = path.join(cacheDir, `${lang}_${slug}.html`);
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  await sleep(1500);
  const res = await fetch(`https://poe2db.tw/${lang}/${slug}`, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${lang}/${slug}: HTTP ${res.status}`);
  const html = await res.text();
  fs.writeFileSync(file, html);
  return html;
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
const text = (html) =>
  String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<span class=.ndash.>[^<]*<\/span>/g, '—')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m])
    .replace(/[ \t]+/g, ' ')
    .trim();

function modsView(html) {
  const key = 'new ModsView(';
  const i = html.indexOf(key);
  if (i < 0) throw new Error('ModsView not found');
  const s = html.slice(i + key.length);
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = 0; j < s.length; j++) {
    const c = s[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === String.fromCharCode(92)) esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return JSON.parse(s.slice(0, j + 1));
    }
  }
  throw new Error('ModsView not closed');
}

const NUM = /\(\s*-?[\d.]+\s*[—–-]\s*-?[\d.]+\s*\)|\d+(?:\.\d+)?/g;
const template = (line) => line.replace(NUM, '#').trim();
const lines = (html) => text(html).split('\n').map((l) => l.trim()).filter(Boolean);
const maxOf = (line) => Math.max(0, ...[...line.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])));

const shown = (html) => [...html.matchAll(/<div class="(?:implicitMod|property)">(.*?)<\/div>/g)].flatMap((m) => lines(m[1]));

function cards(html) {
  return html
    .split('<div class="flex-shrink-0">')
    .slice(1)
    .map((chunk) => {
      const card = chunk.slice(0, 4000);
      const name = /<a class="whiteitem[^"]*"[^>]*>([^<]+)<\/a>/.exec(card)?.[1];
      return name ? { name: text(name), extra: shown(card) } : null;
    })
    .filter(Boolean);
}

const NAMES_PT = JSON.parse(fs.readFileSync(path.join(root, 'renderer', 'public', 'data', 'names-pt.json'), 'utf8'));
function ptName(en) {
  const find = (o) => {
    if (!o || typeof o !== 'object') return null;
    if (typeof o[en] === 'string') return o[en];
    for (const v of Object.values(o)) {
      const hit = find(v);
      if (hit) return hit;
    }
    return null;
  };
  const hit = find(NAMES_PT);
  if (!hit) throw new Error(`no Portuguese name for ${en}`);
  return hit;
}
const implicitOf = (html) => shown(/<div class="implicitMod">.{0,1500}?<div class="separator">/s.exec(html)?.[0] ?? '');

// Types where a shared modifier rolls lower ("# additional Shrines": 2 only on the Overseer Tablet).
function lowerTypes(max, top) {
  const caps = Object.fromEntries(Object.entries(top).filter(([, n]) => n < max));
  return Object.keys(caps).length ? { caps } : null;
}

const JEWEL_EXTRA = {
  en: ['place into an allocated jewel socket on the passive skill tree. right click to remove from the socket.'],
  pt: ['coloque em um encaixe de joia alocado na árvore de habilidades passivas. clique com o botão direito para remover do encaixe.'],
};

// "Upgrades Radius to Medium" comes with the internal size below it, which the game does not show.
const gameLines = (str) => lines(str).filter((l) => !/^local jewel effect /.test(l));

// Modifiers of the last list that PoE2DB no longer has: hidden, but a search saved with them still opens.
function leftGame(id, mods) {
  const file = path.join(outDir, `${id}.json`);
  if (!fs.existsSync(file)) return [];
  const now = new Set(mods.flatMap((m) => m.en.map((l) => l.toLowerCase())));
  return JSON.parse(fs.readFileSync(file, 'utf8')).mods.filter((m) => m.en.every((l) => !now.has(l.toLowerCase()))).map((m) => ({ ...m, old: true }));
}

async function build(id, pages) {
  const dropped = new Set();
  const bases = new Map();
  const mods = new Map();
  const extra = { en: new Set(), pt: new Set() };
  // Magic items carry these in their name ("Honed Stocky Mitts of the Lynx").
  const affixes = { en: new Set(), pt: new Set() };
  for (const [sub, slug, modSlug] of pages) {
    const us = await page('us', slug);
    const pt = await page('pt', slug);
    const en = modsView(modSlug ? await page('us', modSlug) : us);
    const br = modsView(modSlug ? await page('pt', modSlug) : pt);
    const perPage = ONE_BASE.includes(id);
    const title = slug.replace(/_/g, ' ');
    const enCards = perPage ? [{ name: title, extra: implicitOf(us) }] : cards(us);
    const ptCards = perPage ? [{ name: ptName(title), extra: implicitOf(pt) }] : cards(pt);
    if (!enCards.length) throw new Error(`${slug}: no bases found`);
    enCards.forEach((c, i) => {
      const p = ptCards[i];
      if (!perPage && !knownBase(c.name)) {
        dropped.add(c.name);
        return;
      }
      if (!bases.has(c.name)) bases.set(c.name, { en: c.name, pt: p?.name ?? c.name, sub });
      c.extra.forEach((l) => extra.en.add(template(l)));
      p?.extra.forEach((l) => extra.pt.add(template(l)));
    });
    // Portuguese rows are matched by modifier code (hover id); position is the fallback.
    const byHover = new Map((br.normal ?? []).filter((r) => r.hover).map((r) => [r.hover, r]));
    (en.normal ?? []).forEach((r, i) => {
      const gen = Number(r.ModGenerationTypeID);
      if (!(Number(r.DropChance) > 0) || (gen !== 1 && gen !== 2)) return;
      const p = byHover.get(r.hover) ?? br.normal?.[i];
      if (r.Name) affixes.en.add(text(r.Name));
      if (p?.Name) affixes.pt.add(text(p.Name));
      const raw = gameLines(r.str);
      const enLines = raw.map(template);
      // Rows without game text show the internal stat name ("some stat +% [#]").
      if (!enLines.length || enLines.some((l) => /^[a-z]/.test(l))) return;
      const key = `${gen}|${enLines.join('|')}`;
      const cur = mods.get(key) ?? { gen, en: enLines, pt: p ? gameLines(p.str).map(template) : [], max: 0, subs: new Set(), top: {} };
      cur.max = Math.max(cur.max, maxOf(raw[0]));
      if (sub) cur.top[sub] = Math.max(cur.top[sub] ?? 0, maxOf(raw[0]));
      const dec = decimals(raw);
      if (dec.length) cur.dec = [...new Set([...(cur.dec ?? []), ...dec])];
      if (sub) cur.subs.add(sub);
      mods.set(key, cur);
    });
  }
  if (dropped.size) console.log(`${id}: not on the trade site, left out: ${[...dropped].join(', ')}`);
  const data = {
    bases: [...bases.values()],
    mods: [...mods.values()].map(({ top, ...m }) => ({ ...m, subs: [...m.subs], ...(id === 'tablet' && lowerTypes(m.max, top)) })),
    extra: { en: [...extra.en], pt: [...extra.pt] },
    affixes: { en: [...affixes.en].sort(), pt: [...affixes.pt].sort() },
    ...(WORD[id] && { word: WORD[id] }),
    ...(id !== 'tablet' && id !== 'relic' && { names: RARE_NAMES }),
  };
  await supplement(id, data.mods);
  if (id === 'tablet') fixTablet(data);
  if (id === 'jewels') {
    data.mods.push(...leftGame(id, data.mods));
    for (const lang of ['en', 'pt']) data.extra[lang].push(...JEWEL_EXTRA[lang]);
  }
  for (const m of data.mods) if (EQUIP_SINGULAR[m.en[0]]) m.alt = [EQUIP_SINGULAR[m.en[0]]];
  // Every base left out because the trade site does not list it (Claws) is a real empty list, not a failed read.
  save(id, data, { noBases: !data.bases.length && dropped.size > 0 });
}

// Classes whose modifiers come from poe.re: the PoE2DB pages still give the affix names and the implicit lines ("Used when you become Frozen").
const NAME_PAGES = {
  lflasks: ['Life_Flasks'],
  mflasks: ['Mana_Flasks'],
  charms: ['Charms'],
};

async function pageNames(id, data) {
  const affixes = { en: new Set(), pt: new Set() };
  const extra = { en: new Set(data.extra.en), pt: new Set(data.extra.pt) };
  for (const slug of NAME_PAGES[id] ?? []) {
    for (const [lang, site] of [['en', 'us'], ['pt', 'pt']]) {
      const html = await page(site, slug);
      for (const r of modsView(html).normal ?? []) if (r.Name && ['1', '2'].includes(String(r.ModGenerationTypeID))) affixes[lang].add(text(r.Name));
      cards(html).forEach((c) => c.extra.forEach((l) => extra[lang].add(template(l).toLowerCase())));
    }
  }
  return {
    ...data,
    extra: { en: [...extra.en], pt: [...extra.pt] },
    affixes: { en: [...affixes.en].sort(), pt: [...affixes.pt].sort() },
  };
}

// Craft pages of each class: Desecrated, rune, alloy and other special modifiers are not on the lists, so a search must not light them up by accident.
const CRAFT_SLUGS = { body: 'Body_Armours', shields: ['Tower_Shields', 'Crest_Shields', 'Targes'], jewels: ['Ruby', 'Emerald', 'Sapphire', 'Diamond', 'Time-Lost_'] };
const craftDir = path.join(root, 'renderer', 'public', 'data', 'craft');

function craftFiles(id) {
  const pages = CRAFT_SLUGS[id] ?? SETS[id]?.map((p) => p[1]) ?? [];
  const starts = [pages].flat();
  return fs.readdirSync(craftDir).filter((f) => f !== 'index.json' && starts.some((s) => f === `${s}.json` || (CRAFT_SLUGS[id] && f.startsWith(s))));
}

export function withCraftLines(id, data) {
  const extra = { en: new Set(data.extra.en), pt: new Set(data.extra.pt) };
  for (const lang of ['en', 'pt']) {
    const own = new Set(data.mods.flatMap((m) => [...m[lang], ...(m.alt ?? []).flatMap((a) => a[lang])]).map((l) => l.toLowerCase()));
    for (const f of craftFiles(id)) {
      const d = JSON.parse(fs.readFileSync(path.join(craftDir, f), 'utf8'));
      for (const row of [...d.mods, ...(d.desecrated ?? []), ...(d.sockets ?? []), ...(d.essences ?? []), ...(d.alloys ?? []), ...(d.sources ?? []).flatMap((s) => s.rows)]) {
        for (const l of String(row[lang] ?? '').split('\n').map((x) => template(x))) if (l && !own.has(l.toLowerCase())) extra[lang].add(l);
      }
    }
  }
  return { ...data, extra: { en: [...extra.en], pt: [...extra.pt] } };
}

// Which jewels roll each modifier, from their Craft pages (Diamonds roll every colour's); one that left the game has none.
export function withJewelTypes(data) {
  const bases = data.bases.map((b) => ({ ...b, sub: b.en.toLowerCase().replace(/[^a-z]+/g, '-') }));
  const byMod = new Map();
  for (const b of bases) {
    const d = JSON.parse(fs.readFileSync(path.join(craftDir, `${b.en.replace(/ /g, '_')}.json`), 'utf8'));
    for (const row of [...d.mods, ...d.desecrated, ...d.sources.flatMap((s) => s.rows)]) {
      const raw = gameLines(row.en);
      if (!raw.length) continue;
      const key = raw.map(template).join('|').toLowerCase();
      const top = byMod.get(key) ?? {};
      byMod.set(key, { ...top, [b.sub]: Math.max(top[b.sub] ?? 0, maxOf(raw[0])) });
    }
  }
  const mods = data.mods.map(({ caps, ...m }) => {
    const top = m.old ? {} : byMod.get(m.en.join('|').toLowerCase());
    if (!top) throw new Error(`jewels: no jewel rolls ${m.en.join(' / ')}`);
    return { ...m, subs: Object.keys(top), ...lowerTypes(m.max, top) };
  });
  return { ...data, bases, mods };
}

export function checkRegexData(id, data, { noBases = false } = {}) {
  if (!data?.mods?.length) throw new Error(`${id}: no mods read, ${id}.json kept as it was`);
  if (!data.bases?.length && !noBases) throw new Error(`${id}: no bases read, ${id}.json kept as it was`);
}

function save(id, data, opts) {
  checkRegexData(id, data, opts);
  fs.mkdirSync(outDir, { recursive: true });
  const typed = id === 'jewels' ? withJewelTypes(data) : data;
  fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify(withCraftLines(id, typed)));
  console.log(`${id}: ${data.bases.length} bases, ${data.mods.length} mods`);
}

// No network: the lists stay as they are and only the lines to avoid are read again.
function refreshAvoid() {
  for (const id of [...Object.keys(SETS), ...Object.keys(POERE_CLASSES)]) {
    const data = JSON.parse(fs.readFileSync(path.join(outDir, `${id}.json`), 'utf8'));
    save(id, data, { noBases: !data.bases.length });
  }
}

async function main() {
  if (process.argv.includes('--avoid')) return refreshAvoid();
  const want = process.argv.slice(2);
  let failed = 0;
  for (const [id, pages] of Object.entries(SETS)) {
    if (want.length && !want.includes(id)) continue;
    try {
      await build(id, pages);
    } catch (e) {
      failed++;
      console.log(`ERROR ${id}: ${e.message}`);
    }
  }
  for (const id of Object.keys(POERE_CLASSES)) {
    if (want.length && !want.includes(id)) continue;
    try {
      save(id, await pageNames(id, await classData(id)));
    } catch (e) {
      failed++;
      console.log(`ERROR ${id}: ${e.message}`);
    }
  }
  if (failed) process.exit(1);
}

// Importable without running, for fixTablet.
// Compared by real path: a junction or a different drive-letter case must not turn the run into a silent no-op.
const real = (p) => fs.realpathSync.native(p).toLowerCase();
if (process.argv[1] && real(fileURLToPath(import.meta.url)) === real(process.argv[1])) await main();
