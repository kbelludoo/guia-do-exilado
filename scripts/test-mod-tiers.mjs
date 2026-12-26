// Usage: npm run test:mod-tiers (tier and roll of modifier lines from the Craft data; item card rows; Well of Souls choices)
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension (also from the parent folder).
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const web = '../renderer/src/web/';
const mt = await import(web + 'item-check/mod-tiers.ts');
const view = await import(web + 'item-check/item-tiers-view.ts');
const logic = await import(web + 'rewards-scan/rewards-logic.ts');
const { parseItem } = await import('../renderer/src/parser/item-parser.ts');

const root = path.resolve(import.meta.dirname, '..');
let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const craft = (slug) => {
  const d = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/craft', slug + '.json'), 'utf8'));
  return [...d.mods, ...(d.desecrated ?? [])];
};

// A class without a Craft table (waystones, tablets) is not asked for: each request was a console error.
{
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(url);
    return { ok: true, json: async () => JSON.parse(fs.readFileSync(path.join(root, 'renderer/public', url), 'utf8')) };
  };
  const { classTiers, allClasses } = await import(web + 'item-check/mod-tiers-data.ts');
  same([await classTiers('Waystones'), await classTiers('Overseer_Tablet')], [null, null], 'classe sem tabela');
  same(asked, ['data/craft/index.json'], 'só o índice é pedido');
  ok((await classTiers('Rings')) !== null, 'anel tem tabela');
  const index = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/craft/index.json'), 'utf8'));
  same((await allClasses()).length, index.classes.length, 'todas as classes');
  same(asked.length, index.classes.length + 1, 'cada arquivo uma vez');
}

// Keys: the game line and the Craft line meet.
same(mt.lineKey('+92 to maximum Life'), mt.lineKey('+(80—99) to maximum Life'), 'chave igual para valor e faixa');
same(mt.lineKey('Adds 1 to 5 Lightning damage to Attacks'), mt.lineKey('Adds (1—2) to (4—6) Lightning damage to Attacks'), 'chave com dois números');
same(mt.lineValues('Adds 1 to 5 Lightning damage'), [1, 5], 'valores da linha');

// Roll inside a tier.
same(mt.rollOf(92, 80, 99), 12 / 19, 'rolagem no meio');
same(mt.rollOf(99, 80, 99), 1, 'rolagem no topo');
same(mt.rollOf(80, 80, 99), 0, 'rolagem no fundo');

// Synthetic ladder: T1 = highest level; values outside every tier give nothing.
const rows = [
  { id: 'a', fam: 'Life', gen: 1, lvl: 1, w: 1, tags: [], en: '+(10—19) to maximum Life', pt: '' },
  { id: 'b', fam: 'Life', gen: 1, lvl: 20, w: 1, tags: [], en: '+(20—29) to maximum Life', pt: '' },
  { id: 'c', fam: 'Life', gen: 1, lvl: 40, w: 1, tags: [], en: '+(30—39) to maximum Life', pt: '' },
];
const ix = mt.buildIndex([rows, rows]);
const life = ix.get(mt.lineKey('+1 to maximum Life'));
same(life?.length, 1, 'escadas iguais de duas classes viram uma');
same(life?.[0].classes, 2, 'escada conta as duas classes');
same(mt.lookupLine(ix, '+35 to maximum Life')?.tier, 1, 'valor alto = T1');
same(mt.lookupLine(ix, '+12 to maximum Life')?.tier, 3, 'valor baixo = último tier');
same(mt.lookupLine(ix, '+12 to maximum Life')?.tiers, 3, 'conta os tiers');
same(mt.lookupLine(ix, '+99 to maximum Life'), null, 'fora das faixas');
same(mt.affixRoom(2, 3, 3), { prefixes: 2, suffixes: 3, openPrefixes: 1, openSuffixes: 0 }, 'espaço de afixos');

// Text read with one wrong letter still finds the line; a short or unrelated line does not.
same(mt.closestKey(ix, mt.lineKey('+12 to maxirnum Life')), mt.lineKey('+1 to maximum Life'), 'erro de leitura de uma letra');
same(mt.closestKey(ix, mt.lineKey('Choose a Modifier')), null, 'título não é modificador');
same(mt.editDistance('kitten', 'sitting'), 3, 'distância de edição');

// Real ring copied with Ctrl+Alt+C: the Craft data must agree with the tier the game wrote.
const ringRaw = fs.readFileSync(path.join(root, 'scripts/fixtures/items/breach-ring.txt'), 'utf8');
const ring = parseItem(ringRaw);
const rings = mt.buildIndex([craft('Rings')]);
for (const m of ring.mods.filter((x) => x.tier)) {
  const line = m.lines[0].map((p) => p.text ?? p.shown ?? '').join('');
  const found = mt.lookupLine(rings, line);
  same(found?.tier, m.tier, `anel: tier pelos dados do Craft (${line})`);
}
const rv = view.tierView(ring, ringRaw, rings);
same(rv.rows.length, 5, 'card: cinco modificadores (sem o implícito)');
same(rv.rows.map((r) => r.tier), [9, 5, 1, 4, 2], 'card: tiers do jogo');
same(rv.rows.map((r) => r.kind), Array(5).fill('explicit'), 'card: tipo de cada modificador');
ok(rv.rows.every((r) => r.tiers && r.tiers >= r.tier), 'card: quantos tiers existem');
same(rv.rows[1].text, '+92 to maximum Mana', 'card: texto sem a faixa');
same(rv.room, { prefixes: 2, suffixes: 3, openPrefixes: 1, openSuffixes: 0, max: 3 }, 'card: prefixos e sufixos');
same(view.tierView({ ...ring, rarity: 'Unique' }, ringRaw, rings).rows.length, 0, 'card: único fica sem tiers');
same(view.rawModBlocks(ringRaw).length, ring.mods.length, 'blocos do texto na mesma ordem do parser');

// Fixed-value tiers (21/12/2026 tests: "T2 of ?"): "Grants 4 Life per Enemy Hit" is T2 of 4 in Daggers, also without the game's tier.
const daggerRaw = fs.readFileSync(path.join(root, 'scripts/fixtures/items/obsidian-dagger-ambush-bleed.txt'), 'utf8');
const daggers = mt.buildIndex([craft('Daggers')]);
const regrowth = view.tierView(parseItem(daggerRaw), daggerRaw, daggers).rows.find((r) => /Life per Enemy Hit/.test(r.text));
same([regrowth?.tier, regrowth?.tiers], [2, 4], 'card: valor fixo com o total de tiers');
same(mt.lookupLine(daggers, 'Grants 4 Life per Enemy Hit')?.tier, 2, 'cópia sem tier: valor fixo acha o tier');
same(mt.lookupLine(daggers, 'Grants 9 Life per Enemy Hit'), null, 'valor fixo fora dos tiers');
// The card text drops "— Unscalable Value" like the parser (Gale Wound jewel, debug log #100).
same(view.rawModBlocks('Item Class: Jewels\n--------\n{ Prefix Modifier "Gale" }\nUpgrades Radius to Large — Unscalable Value\n10(8-12)% increased Damage'), [['Upgrades Radius to Large', '10% increased Damage']], 'card: sem "Unscalable Value"');
same(view.rawModBlocks('Classe do Item: Joias\n--------\n{ Modificador Prefixo }\nAumenta o Raio para Grande — Valor não escalável'), [['Aumenta o Raio para Grande']], 'card: sem "Valor não escalável"');

// Item card texts: the value inside the waystone modifier, name and class as copied.
{
  const tx = await import(web + 'item-check/item-text.ts');
  const { MAP_MOD_LABELS } = await import(web + 'map-check/map-mods-pt.ts');
  const { parseMap } = await import('../renderer/src/parser/map-parser.ts');
  const plain = (l, v) => tx.modLabel(l, v).map((g) => g.t).join('');
  same(plain('Monsters have # increased Critical Hit Chance / Monsters have # Critical Damage Bonus', '222%/+22%'), 'Monsters have 222% increased Critical Hit Chance / Monsters have +22% Critical Damage Bonus', 'waystone: dois valores');
  same(plain('+#% de resistências elementais para monstros', '+34%'), '+34% de resistências elementais para monstros', 'waystone PT: um sinal só');
  same(plain('Jogadores têm -#% de velocidade de recarga', '27%'), 'Jogadores têm -27% de velocidade de recarga', 'waystone PT: sinal do texto fica');
  same(plain('less effect of Curses on Monsters', '47%'), '47% less effect of Curses on Monsters', 'waystone: valor na frente');
  same(plain('Item Rarity', '+24%'), 'Item Rarity +24%', 'waystone: propriedade com o valor no fim');
  same(plain('Monsters have # increased Accuracy Rating', ''), 'Monsters have increased Accuracy Rating', 'waystone: sem valor');
  const defs = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/map-mods.json'), 'utf8')).mods;
  const byId = new Map(defs.map((d) => [d.id, d]));
  const labels = [(id) => byId.get(id)?.patterns[0]?.join(' / ') ?? id, (id) => MAP_MOD_LABELS[id] ?? id, (id) => byId.get(id)?.ptPatterns?.[0]?.join(' / ') ?? id];
  for (const f of ['waystones-en.txt', 'waystones-log-en.txt'])
    for (const raw of fs.readFileSync(path.join(root, 'scripts/fixtures', f), 'utf8').replace(/\r/g, '').split(/^=====$/m)) {
      const it = parseItem(raw.trim());
      if (!it) continue;
      for (const label of labels) for (const m of parseMap(it, defs, () => 1, () => false, label).mods) {
        const text = plain(m.label, m.value);
        ok(!/#|%%|[+-]{2}/.test(text) && m.value.split('/').every((v) => text.includes(v)), `waystone real: "${text}" (${m.value})`);
      }
    }
  same(tx.copiedHead(ringRaw), { itemClass: 'Rings', names: ['Golem Finger', 'Breach Ring'] }, 'card: nome e base');
  same(tx.copiedHead('Classe do Item: Arcos\r\nRaridade: Raro\r\nPenacho Gigante\r\nArco Belicista\r\n--------\r\nx'), { itemClass: 'Arcos', names: ['Penacho Gigante', 'Arco Belicista'] }, 'card PT: nome e base');
  same(tx.copiedHead(fs.readFileSync(path.join(root, 'scripts/fixtures/items/snare-trap-cannot-use.txt'), 'utf8')), { itemClass: 'Traps', names: ['Dread Tool', 'Snare Trap'] }, 'card: aviso de item que não dá para usar não vira o nome');
  same(tx.copiedHead('Classe do Item: Arcos\nRaridade: Único\nVocê não pode usar este item. Os efeitos serão ignorados.\n--------\nPenacho Gigante\nArco Belicista\n--------\nx').names, ['Penacho Gigante', 'Arco Belicista'], 'card PT: aviso não vira o nome');
  same(tx.copiedHead('x'), { itemClass: '', names: [] }, 'card: texto que não é item');
  same(tx.countParts('Prefixos 2/3').map((g) => g.t), ['Prefixos ', '2/3'], 'card: contagem em negrito');
}

// Portuguese client (21/12/2026, scripts/fixtures/itens-pt-21-12.txt): rows in Portuguese, also when a rune section comes before the mods.
{
  const fx = await import('./item-fixtures.mjs');
  const translate = await fx.ptTranslator(fx.loadTradeData());
  if (translate) {
    const real = fs.readFileSync(path.join(root, 'scripts/fixtures/itens-pt-21-12.txt'), 'utf8').replace(/\r/g, '').split(/^=====$/m).map((b) => b.trim());
    const bows = mt.buildIndex([craft('Bows')]);
    const veiled = view.tierView(parseItem(translate(real[0])), real[0], bows);
    same(veiled.rows.map((r) => r.text), ['Adiciona de 53 a 83 de dano de fogo', 'Dano elemental com ataques aumentado em 80%', '+25 à Destreza', 'Ganha 68 de vida por inimigo morto'], 'card PT: arco com sufixo profanado');
    same(veiled.rows.map((r) => r.tier), [3, 2, 3, 2], 'card PT: tiers de "Nível"');
    const rune = view.tierView(parseItem(translate(real[1])), real[1], bows);
    same(rune.rows.map((r) => r.text.split('\n')[0]), ['Adiciona de 64 a 113 de dano de fogo', 'Adiciona de 24 a 40 de dano físico', 'Dano físico aumentado em 154%', 'Ganha 67 de vida por inimigo morto', 'Velocidade de ataque aumentada em 14%', '+2 ao nível de todas as habilidades de ataque'], 'card PT: arco com runa');
    same(rune.rows.map((r) => r.tier), [2, 3, 3, 2, 1, 1], 'card PT: tiers do arco com runa');
  } else console.log('(sem as listas do trade: card em português pulado)');
}

// Well of Souls: options from real screen lines, tiers of the item's own class.
const wm = await import(web + 'rewards-scan/well-match.ts');
const slugs = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/craft/index.json'), 'utf8')).classes.map((c) => c.slug);
const classes = slugs.map((slug) => {
  const d = JSON.parse(fs.readFileSync(path.join(root, `renderer/public/data/craft/${slug}.json`), 'utf8'));
  return { slug, rows: [...d.mods, ...(d.desecrated ?? []).map((r) => ({ ...r, own: true }))], art: [] };
});
const L = (t, x, y, w, h) => ({ t, x, y, w, h });
const twoLadders = { slug: 'x', art: [], rows: [[78, '(16-20)', 0], [40, '(8-12)', 0], [65, '(25-35)', 1]].map(([lvl, v, own]) => ({ fam: 'F', gen: 'Suffix', lvl, en: `${v}% increased Test Power`, pt: '', own: !!own })) };
const ladder = (t) => wm.classFits(wm.wellOptions([L(t, 0, 0, 9, 9)]), [twoLadders], 'en')[0]?.tiers[0];
same([ladder('30% increased Test Power'), ladder('10% increased Test Power')].map((t) => [t?.tier, t?.tiers]), [[1, 1], [2, 2]], 'well: mod profanado tem a própria escada');
const tiara = [L('+58 TO MAXIMUM ENERGY SHIELD', 985, 1049, 543, 31), L('1796 INCREASED RARITY OF ITEMS FOUND', 932, 1211, 650, 31), L('37% INCREASED ENERGY SHIELD', 1003, 1350, 507, 31), L('+28 TO MAXIMUM MANA', 1057, 1394, 399, 28), L('CONFIRM', 1176, 1512, 158, 23)];
const tOpts = wm.wellOptions(tiara);
same(tOpts.map((o) => o.text), ['+58 TO MAXIMUM ENERGY SHIELD', '17% INCREASED RARITY OF ITEMS FOUND', '37% INCREASED ENERGY SHIELD\n+28 TO MAXIMUM MANA'], 'well: três opções, a dupla junta e o botão fora');
const tFits = wm.classFits(tOpts, classes, 'en');
same(tFits.map((f) => f.slug), ['Helmets_int'], 'well: só capacete de Energy Shield pode ter as três');
const tier = (list, o) => {
  const c = list.find((x) => x.option === o);
  return c && [c.info.tier, c.info.tierMax, c.info.tiers];
};
const tCh = wm.wellChoices(tOpts, tFits);
same(tOpts.map((o) => tier(tCh, o)), [[2, 2, 8], [1, 1, 3], [2, 2, 6]], 'well: tiers da Ancestral Tiara');
same(tCh.map((c) => c.rank), [1, 2, 3], 'well: ordem');
const mk = (tier, tiers, roll) => ({ tier, tiers, min: 1, max: 9, value: 5, roll });
const three = [0, 1, 2].map((i) => ({ text: String(i), x: 0, y: i, w: 1, h: 1 }));
// "Flask Effect Duration" read right: a class that only has the look-alike "Charm Effect Duration" does not count.
{
  const cls = (slug, en) => ({ slug, art: [], rows: [{ en, pt: '', fam: 'f', gen: 1, own: false, lvl: 1 }] });
  const flask = cls('a', '(5—10)% increased Flask Effect Duration');
  const charm = cls('b', '(5—10)% increased Charm Effect Duration');
  const read = (t) => wm.classFits(wm.wellOptions([L(t, 0, 0, 9, 9)]), [flask, charm], 'en').map((f) => f.slug);
  same(read('9% increased Flask Effect Duration'), ['a'], 'well: texto exato numa classe tira as parecidas');
  same(read('9% increased Flosk Effect Duration').includes('a'), true, 'well: letra lida errado ainda acha');
}
same(wm.wellChoices(three, [{ slug: 'a', art: [], tiers: [mk(3, 10, 1), mk(2, 3, 0), mk(2, 3, 0.5)] }]).map((c) => c.option.text), ['2', '1', '0'], 'well: tier mais alto primeiro, depois a rolagem');
{
  // The value fits tier 1 of a short ladder and tier 2 of a longer one: both are shown.
  const row = (en, fam, lvl) => ({ en, pt: '', fam, gen: 1, own: false, lvl });
  const two = [{ slug: 'a', art: [], rows: [row('+(10—20) to Armour', 'f1', 1), row('+(1—9) to Armour', 'f2', 1), row('+(15—25) to Armour', 'f2', 20), row('+(30—40) to Armour', 'f2', 40)] }];
  const opts = wm.wellOptions([L('+18 to Armour', 0, 0, 9, 9)]);
  const info = wm.wellChoices(opts, wm.classFits(opts, two, 'en'))[0].info;
  same([info.tier, info.tierMax], [1, 2], 'well: duas famílias servem, mostra os dois tiers');
}
const bow = [L('43% INCREASED CRITICAL HIT CHANCE', 945, 1049, 619, 31), L('10% INCREASED SPIRIT RESERVATION EFFICIENCY OF SKILLS', 790, 1211, 932, 28), L('GAIN 32 MANA PER ENEMY KILLED', 984, 1373, 544, 31)];
const bOpts = wm.wellOptions(bow);
const bFits = wm.classFits(bOpts, classes, 'en');
ok(bFits.length > 1 && bFits.some((f) => f.slug === 'Bows') && !wm.classesDisagree(bFits), 'well: várias armas servem e concordam');
same(bOpts.map((o) => tier(wm.wellChoices(bOpts, bFits), o)), [[3, 3, 6], [1, 1, 1], [2, 2, 8]], 'well: tiers do arco');
const es = wm.wellOptions([tiara[0]]);
const esFits = wm.classFits(es, classes, 'en');
ok(wm.classesDisagree(esFits), 'well: +58 sozinho depende da classe');
const span = wm.wellChoices(es, esFits)[0].info;
ok(span.tier < span.tierMax && !span.sure, 'well: classe incerta mostra a faixa de tiers');
const fake = (slug, tiers) => ({ slug, art: [], tiers: [{ tier: 2, tiers, min: 48, max: 60, value: 58, roll: 0.8 }] });
same(wm.wellChoices(es, [fake('a', 5), fake('b', 8)])[0].info.sure, false, 'well: mesmo tier em escadas diferentes não é certeza');
same(wm.wellChoices(es, [fake('a', 8), fake('b', 8)])[0].info.sure, true, 'well: classes iguais, certeza');
same(wm.wellChoices(es, [fake('a', 8), { slug: 'b', art: [], tiers: [null] }])[0].info.sure, false, 'well: classe que não tem a opção tira a certeza');
same(wm.wellChoices(es, esFits.filter((f) => f.slug === 'Body_Armours_int'))[0].info.tier, 5, 'well: o mesmo +58 é T5 no peitoral');
same(wm.wellOptions([L('WELL', 0, 0, 1, 1)]), [], 'well: linha sem número não é opção');
// Copied from the game: 28 to 51 was T2 and 24 to 40 was T3, but both numbers also fit the tier above.
const flat = (t, slug) => { const o = wm.wellOptions([L(t, 0, 0, 9, 9)]); const i = wm.wellChoices(o, wm.classFits(o, classes.filter((c) => c.slug === slug), 'en'))[0].info; return [i.tier, i.tierMax, i.sure]; };
same(flat('Adds 24 to 40 Physical Damage', 'Bows'), [2, 3, true], 'well: faixas que se cruzam mostram os dois tiers');
same(flat('+3 to Level of all Projectile Skills', 'Bows').slice(1), [flat('+3 to Level of all Projectile Skills', 'Bows')[0], true], 'well: valor fixo é um tier só');
same(wm.classFits(wm.wellOptions([L('12 nonsense here now', 0, 0, 9, 9)]), classes, 'en'), [], 'well: texto desconhecido');
same(wm.fixPercent('+1796 to Fire Resistance'), '+17% to Fire Resistance', 'well: % lido como 96 na resistência');
same(wm.fixPercent('+196 to maximum Life'), '+196 to maximum Life', 'well: 196 de vida continua 196');
same(wm.fixPercent('37% increased Energy Shield'), '37% increased Energy Shield', 'well: % certo não muda');
const ptOpt = wm.wellOptions([L('+31 À FORÇA', 0, 0, 200, 22)]);
ok(wm.wellChoices(ptOpt, wm.classFits(ptOpt, classes, 'pt')).length === 1, 'well: jogo em português');

const shock = wm.wellOptions([L('ADDS 1 TO 81 LIGHTNING DAMACE', 976, 1049, 558, 28)]);
const shockInfo = wm.wellChoices(shock, wm.classFits(shock, classes.filter((c) => c.slug === 'Bows'), 'en'))[0].info;
same([shock[0].text, shockInfo.tier, shockInfo.value], ['ADDS 1 TO 81 LIGHTNING DAMAGE', 5, 81], 'well: dano "de X a Y" mostra o maior número');
ok(shockInfo.min <= 81 && shockInfo.max >= 81, 'well: faixa do maior número');

// Remnant: name and amount of each line.
const rm = await import(web + 'rewards-scan/remnant-match.ts');
same(rm.parseReward("6x Arcanist's Etcher"), { qty: 6, name: "Arcanist's Etcher" }, 'remnant: quantidade e nome');
same(rm.parseReward('Ix Divine Orb'), { qty: 1, name: 'Divine Orb' }, 'remnant: 1x lido como Ix');
same(rm.parseReward('Divine Orb').qty, null, 'remnant: sem quantidade lida');
const rewardNames = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/runeshape-rewards.json'), 'utf8')).rewards.map((r) => r.name);
ok(rewardNames.every((n) => rm.closestName(n.toUpperCase(), rewardNames) === n), 'remnant: cada recompensa acha o próprio nome');
same(rm.closestName('Arcanists Etcber', rewardNames), "Arcanist's Etcher", 'remnant: uma letra errada');
same(rm.closestName('Thaumaturgic Flux (Level 99)', rewardNames), null, 'remnant: nível que não existe não vira outro');
same(rm.closestName('Skill Level 20: Conductive Runes', rewardNames), null, 'remnant: gema de habilidade fica sem preço');
const rl = [L('2x Chaos Orb', 0, 200, 9, 9), L('Ix Divine Orb', 0, 100, 9, 9), L('Exalted Orb', 0, 300, 9, 9)];
const rrw = rm.remnantRows(rl, new Map(rewardNames.map((n) => [n, n])), new Map([['divine orb', { div: 1 }], ['chaos orb', { div: 0.01 }], ['exalted orb', { div: 0.002 }]]));
same(rrw.map((r) => [r.name, r.qty, r.div]), [['Divine Orb', 1, 1], ['Chaos Orb', 2, 0.02], ['Exalted Orb', 0, null]], 'remnant: de cima para baixo, preço vezes a quantidade');
same(rm.bestReward(rrw).name, 'Divine Orb', 'remnant: a melhor');
same(rm.bestReward(rrw.slice(0, 1)), null, 'remnant: uma só não ganha destaque');

const pt = mt.buildIndex([craft('Rings')], 'pt');
ok(mt.lookupLine(pt, '+31 à Força')?.tier >= 1, 'well: tela do jogo em português');
same(mt.lookupLine(pt, '+31 to Strength'), null, 'índice em português não lê inglês');

// Text for a modifier with a single tier.
same(mt.tierCountKey('tiers.of', 1), 'tiers.of.one', 'um tier só: texto próprio');
same(mt.tierCountKey('tiers.of', 8), 'tiers.of', 'vários tiers: plural');
same(mt.tierCountKey('tiers.of', null), 'tiers.of', 'sem total de tiers');
const i18nDict = (f) => fs.readFileSync(path.join(root, 'renderer/src/web/i18n', f), 'utf8');
for (const f of ['pt-BR.ts', 'en.ts']) {
  const d = i18nDict(f);
  ok(/'tiers\.of\.one':/.test(d) && /'rscan\.more\.one':/.test(d), `${f}: textos de um tier e de um item`);
  ok(!/'[^']+\.one': '[^']*\b(tiers|itens|items)\b/.test(d), `${f}: singular sem plural`);
}

// Where the Ritual list and the Well flags go.
const rBox = logic.ritualCardBox({ x: 617, y: 534, cell: 105.4, cols: 12, rows: 10 }, 3840, 2160);
ok(rBox.left > 49 && rBox.left < 52 && rBox.left + rBox.width < 65.4, 'ritual: lista entre a janela e o inventário');
const narrow = logic.ritualCardBox({ x: 617, y: 534, cell: 105.4, cols: 12, rows: 10 }, 2000, 2160);
ok(narrow.left + narrow.width <= 100.01, 'ritual: janela estreita, dentro da tela');
same(logic.ritualCardBox(undefined, 3840, 2160), null, 'ritual: sem grade, sem lugar');
const title = L('The Well of Souls', 554, 215, 146, 16);
const opts = [L('', 492, 524, 271, 15), L('', 466, 605, 325, 15), L('', 501, 675, 253, 36)];
ok(Math.abs(logic.wellCenter(opts, title) - 627.5) < 1, 'well: meio da janela pelo título e pelas opções');
ok(Math.abs(logic.wellCenter([opts[0], opts[2]], undefined) - 627.5) < 1, 'well: meio sem o título');
ok(Math.abs(logic.wellCenter([L('', 466, 605, 90, 15), opts[0], opts[2]], title) - 627.5) < 1.5, 'well: linha lida pela metade não puxa o meio');
same(logic.wellCenter([], undefined), 0, 'well: sem nada lido');

// Progress pill and the reason when nothing was read.
same(logic.progressSteps('read').map((s) => s.state), ['done', 'on', 'todo'], 'pílula: lendo o texto');
same(logic.progressSteps('items').map((s) => s.key), ['rscan.step.capture', 'rscan.step.read', 'rscan.step.items'], 'pílula: achando os itens');
same(logic.progressSteps('tiers')[2], { key: 'rscan.step.tiers', state: 'on' }, 'pílula: conferindo os tiers');
same(logic.failKey('none', ''), 'rscan.nothing', 'falha: nenhuma das três janelas');
same(logic.failKey('well', ''), 'rscan.err.failed', 'falha: janela achada, texto não lido');
same(logic.failKey('error', 'capture'), 'rscan.err.capture', 'falha: captura');
same(logic.failKey('error', 'no-engine'), 'rscan.err.noOcr', 'falha: sem leitor de texto');
same(logic.failKey('error', 'timeout'), 'rscan.err.ocr', 'falha: leitura do texto');
same(logic.failKey('error', 'failed'), 'rscan.err.failed', 'falha: erro do app');

// Ritual: prices, highlight and order.
const prices = new Map([
  ['divine orb', { name: 'Divine Orb', div: 1, image: '' }],
  ['chaos orb', { name: 'Chaos Orb', div: 0.01, image: '' }],
]);
const items = [
  { name: 'chaos orb', cat: 'currency', score: 0.9, x: 0, y: 0, size: 40 },
  { name: 'divine orb', cat: 'currency', score: 0.9, x: 40, y: 0, size: 40 },
  { name: 'omen of light', cat: 'ritual', score: 0.9, x: 80, y: 0, size: 40 },
];
const rr = logic.ritualRows(items, prices, 400, 50);
same(rr.map((r) => r.name), ['Divine Orb', 'Chaos Orb', 'Omen of Light'], 'ritual: mais caro primeiro, sem preço no fim');
same(rr.map((r) => r.hot), [true, false, false], 'ritual: destaque acima do limite');
same(rr[1].ex, 4, 'ritual: valor em exalted');
same(logic.pagesFor(items), ['Currency', 'Ritual'], 'ritual: páginas do poe.ninja');
same(logic.frac(50, 200), 0.25, 'posição em fração');

// Tower Shields, Crest Shields and Targes have one table each, whatever the defence.
const { craftSlug } = await import(web + 'item-check/mod-tiers-data.ts');
for (const page of ['Tower_Shields_str', 'Tower Shields_str_int', 'Crest_Shields_str_int', 'Targes_dex_int', 'Body Armours_str_int', 'Bows']) {
  const slug = craftSlug(page);
  ok(fs.existsSync(path.join(root, 'renderer/public/data/craft', slug + '.json')), `tabela de ${page}: ${slug}.json`);
}

console.log(errors ? `${errors} erro(s) em ${checked} conferências` : `ok: ${checked} conferências`);
process.exit(errors ? 1 : 0);
