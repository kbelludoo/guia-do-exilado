// Usage: node dataParser/import-map-mods-pt.mjs (run again on a new league/patch)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const file = path.join(root, 'renderer/public/data/map-mods.json');
const UA = { 'User-Agent': 'GuiaDoExilado-import (dados abertos)' };

const get = async (host) => {
  const r = await fetch(`https://${host}/api/trade2/data/stats`, { headers: UA });
  if (!r.ok) throw new Error(`${host}: HTTP ${r.status}`);
  return (await r.json()).result;
};

const flat = (groups) => new Map(groups.flatMap((g) => g.entries.map((e) => [e.id, e.text])));
const norm = (t) =>
  t
    .replace(/ㅤ/g, '')
    .toLowerCase()
    .replace(/[%+]/g, '')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/#\s*/g, '# ')
    .replace(/\s+/g, ' ')
    .trim();

const OVERRIDE = {
  // the trade site writes "Monster have"
  'Monsters have # increased Elemental Ailment Application': 'Monstros têm a aplicação de afecção elemental aumentada em #%',
  // the trade site only has the "more" version; "less" is -#% in the same format
  'Players have # less Cooldown Recovery Rate': 'Jogadores têm -#% de velocidade de recarga',
  'less effect of Curses on Monsters': '-#% de efeito de maldições em monstros',
};

// Abyss mods and 317: the waystone and the trade site word them differently ("Área"/"Mapa", singular, "3 out of every 10"). From both, and PoE2DB.
const BY_ID = {
  302: [['Área contém # Abismos adicionais'], ['Mapa contém # Abismos adicionais']],
  303: [['Abismos têm a geração de monstros aumentada em #%'], ['Abismos no mapa têm a geração de monstros aumentada em #%']],
  304: [
    ['Mais # monstros raros adicionais são gerados dos Abismos', 'Área está infestada pelos Abissais', 'Área contém # Abismos adicionais'],
    ['Mais # monstros raros adicionais são gerados dos Abismos no mapa', 'Mapa está infestado pelos abissais', 'Mapa contém # Abismos adicionais'],
  ],
  306: [['Área contém # Rainha Incubadora adicional'], ['Área contém # Rainhas Incubadoras adicionais']],
  309: [
    ['Monstros abissais têm a dificuldade e a recompensa aumentadas para cada fosso fechado'],
    ['Monstros abissais no mapa têm a dificuldade e a recompensa aumentadas para cada fosso fechado'],
  ],
  310: [['Fossos Abissais na área sempre têm recompensas']],
  311: [['Monstros raros naturais na área têm # modificador abissal adicional'], ['Monstros raros naturais na área têm # modificadores abissais adicionais']],
  312: [['Monstros raros naturais na área devoram a alma dos monstros mortos na presença deles', 'Jogadores roubam as almas devoradas de monstros raros mortos na área']],
  313: [['Jogadores e seus lacaios não causam dano por # segundos a cada # segundos']],
  314: [['Jogadores têm -#% de velocidade de habilidade e de movimento a cada vez que usaram uma habilidade recentemente']],
  315: [['Monstros infligem # Vinha Constringente ao atingir'], ['Monstros infligem # Vinhas Constringentes ao atingir']],
  316: [['Jogadores recebem Sentença de Morte por # segundos', 'após matarem um monstro raro ou único']],
  317: [['Área tem trechos de chão de sifão de mana']],
};

const [ptStats, enStats] = await Promise.all([get('br.pathofexile.com'), get('www.pathofexile.com')]);
const pt = flat(ptStats);
const en = flat(enStats);
// An empty answer would delete every ptPatterns below.
if (!pt.size || !en.size) {
  console.error(`site de trade sem estatísticas (pt ${pt.size}, en ${en.size}): map-mods.json mantido como estava`);
  process.exit(1);
}
const index = new Map();
for (const [id, text] of en) {
  const k = norm(text);
  if (!index.has(k)) index.set(k, []);
  index.get(k).push(id);
}

const data = JSON.parse(fs.readFileSync(file, 'utf8'));
let ok = 0;
let miss = 0;
for (const m of data.mods) {
  const out = BY_ID[m.id] ?? m.patterns.map((variation) =>
    variation.map((line) => {
      if (OVERRIDE[line]) return OVERRIDE[line];
      const ids = index.get(norm(line)) ?? [];
      const texts = [...new Set(ids.map((i) => pt.get(i)).filter(Boolean))];
      return texts[0] ? texts[0].replace(/ㅤ/g, '').trim() : null;
    }),
  );
  if (out.length && out.every((v) => v.every(Boolean))) {
    m.ptPatterns = out;
    ok++;
  } else {
    delete m.ptPatterns;
    if (m.patterns.length) {
      miss++;
      console.log(`sem texto em português: ${m.id} ${JSON.stringify(m.patterns[0])}`);
    }
  }
}
if (!ok) {
  console.error('nenhum modificador com texto em português: map-mods.json mantido como estava');
  process.exit(1);
}
data._sourcePt = 'ptPatterns: texto em português dos modificadores, do site de trade br.pathofexile.com (mesmos ids do inglês).';
fs.writeFileSync(file, JSON.stringify(data, null, 1) + '\n', 'utf8');
console.log(`${ok} modificadores com texto em português, ${miss} sem (a maioria são mods antigos que não rolam mais).`);
