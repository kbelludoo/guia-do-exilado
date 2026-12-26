// Usage: npm run test:follow
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire, registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const stage = await import('../renderer/src/web/builds/follow/follow-stage.ts');
const require = createRequire(import.meta.url);
const model = require('../main/src/follow/follow-model.cjs');
const pobFollow = require('../main/src/follow/pob-follow.cjs');
const pobData = require('../main/src/pob/pob-build-data.cjs');

const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'scripts', 'fixtures', 'follow');
let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

// --- level in stage titles (real titles from Mobalytics, Maxroll and PoB builds) ---
const hints = {
  'Até level 14': { level: 1, act: null },
  'Do 15 ao 30': { level: 15, act: null },
  '59+': { level: 59, act: null },
  '60 +': { level: 60, act: null },
  '59+ Flameblast Swap (Opcional)': { level: 59, act: null },
  'Level 15-28 (Act 2)': { level: 15, act: 2 },
  'Level 29-58+ (Act 3+)': { level: 29, act: 3 },
  'Act 1 {1}': { level: null, act: 1 },
  'Ato 3': { level: null, act: 3 },
  'Interludes+ {5}': { level: null, act: 5 },
  'Leaguestart Absolute Minimum Entry (lvl 70 ish)': { level: 70, act: null },
  'Besos-Maxing Step 1 [ ~500-600 Div ish ]': { level: null, act: null },
  'Medium Budget Step 2': { level: null, act: null },
  'Early Endgame (Grenades)': { level: null, act: null },
  'Lvl 40-60': { level: 40, act: null },
  'Acts 4-6': { level: null, act: 4 },
  'Atos 1 a 3': { level: null, act: 1 },
  'Acts 4 to 6 (lvl 42)': { level: 42, act: 4 },
  // Map tiers, prices, links and passive points are not levels.
  'Maps Tier 11-15': { level: null, act: null },
  'Tier 15-16 lvl 85+': { level: 85, act: null },
  'T1-5 Maps 65-75': { level: 65, act: null },
  'Endgame T15+': { level: null, act: null },
  'Endgame (5-10 div)': { level: null, act: null },
  'Endgame (50+ div)': { level: null, act: null },
  '20-40 ex': { level: null, act: null },
  '4-6 Link': { level: null, act: null },
  '98 points': { level: null, act: null },
  '1-20 points': { level: 1, act: null },
  '21-40 pontos': { level: 21, act: null },
  '61-90 points': { level: 61, act: null },
  '91-120 points': { level: 91, act: null },
  '40+ points': { level: 40, act: null },
  'Level 32 (24-30 points)': { level: 32, act: null },
  'Up to level 30 (20-29 points)': { level: 1, act: null },
  'Up to 30 points': { level: 1, act: null },
  'Até 40 pontos': { level: 1, act: null },
  'Até 40 div': { level: null, act: null },
  'Levels 1-30 Chaos': { level: 1, act: null },
  'Lvls 20-40 Exalted Gear': { level: 20, act: null },
  'Níveis 20-40 Caos': { level: 20, act: null },
  'Level 90 Divine Farm': { level: 90, act: null },
  'Level 20-40 exalted gear': { level: 20, act: null },
  'Nível 40 pontos': { level: 40, act: null },
  // Chaos and Divine are also damage and skill names: only an amount of the orb is a price.
  '31-64 Chaos DoT': { level: 31, act: null },
  '1-30 Chaos Inoculation': { level: 1, act: null },
  '65+ Chaos-DoT': { level: 65, act: null },
  '31-64 Chaos/Bleed': { level: 31, act: null },
  '31-64 Caos DoT': { level: 31, act: null },
  'Level 20 Chaos Bolt': { level: 20, act: null },
  '30-50 Divine Shield': { level: 30, act: null },
  '31-64 Point Blank': { level: 31, act: null },
  '50 chaos': { level: null, act: null },
  '5-10 chaos': { level: null, act: null },
  'Endgame (50+ chaos)': { level: null, act: null },
  '5-10 chaos budget': { level: null, act: null },
  '20 chaos starter': { level: null, act: null },
  '10 chaos orb': { level: null, act: null },
  '5-10 chaos orbs': { level: null, act: null },
  '5-10 chaos / 1 div': { level: null, act: null },
  '5-10 divine orbs': { level: null, act: null },
  '5-10 divine budget': { level: null, act: null },
  '20-40 exalted gear': { level: null, act: null },
  '5-10 caos': { level: null, act: null },
  '5-10 caos de orçamento': { level: null, act: null },
  '5-10 orbes do caos': { level: null, act: null },
  '5-10 divinos': { level: null, act: null },
  '20-40 orbes exaltados': { level: null, act: null },
  '': { level: null, act: null },
};
for (const [t, want] of Object.entries(hints)) same(model.levelHints(t), want, `nível no título "${t}"`);
same(model.cleanTitle('  Act 1 {1} '), 'Act 1', 'tira a marca {n} do título');

// --- equipment slots from every source ---
const slots = { 'Weapon 1': 'weapon', 'Weapon 2': 'offhand', 'Body Armour': 'body', 'Ring 2': 'ring2', mainHand: 'weapon', offHand: 'offhand', leftRing: 'ring1', rightRing: 'ring2', extraRing: 'ring3', 'Flask 1': 'flask1', charm2: 'charm2', 'Weapon 1 Swap': null, 'Arm 1': null };
for (const [name, want] of Object.entries(slots)) same(model.slotOf(name), want, `espaço "${name}"`);

// --- makeStage / makeBuild ---
const s1 = model.makeStage({ id: 1, title: 'Do 15 ao 30', groups: [{ label: '', enabled: true, gems: [] }], items: [{ slot: 'belt', name: '' }] });
same([s1.level, s1.levelFrom, s1.groups.length, s1.items.length, s1.tree], [15, 'title', 0, 0, null], 'etapa limpa grupos e itens vazios');
const s2 = model.makeStage({ id: 2, title: 'Endgame', level: 68 });
same([s2.level, s2.levelFrom], [68, 'source'], 'nível da fonte ganha do título');
ok(model.makeStage({ title: 'x', level: 0 }).level === null, 'nível 0 é ignorado');
const empty = model.makeBuild({ stages: [model.makeStage({ title: 'nada' })] });
same(empty.stages.length, 0, 'etapa sem conteúdo some da build');

// --- PoB items and notes ---
const item = pobData.parseItem(`Rarity: RARE
Rapture Spiral
Mnemonic Ring
Unique ID: abc
Item Level: 82
LevelReq: 57
Implicits: 1
{crafted}8% increased maximum Mana
24% increased Cast Speed
Corrupted
<ModRange id="1" range="0.5"/>`);
same(item, { name: 'Rapture Spiral', base: 'Mnemonic Ring', rarity: 'rare', mods: ['8% increased maximum Mana', '24% increased Cast Speed'], implicitCount: 1 }, 'item raro do PoB');
const warded = pobData.parseItem('Rarity: RARE\nRapture Spiral\nMnemonic Ring\nBase Type Id: Metadata/Items/Rings/Ring1\nRunic Ward: 292\nImplicits: 0\n24% increased Cast Speed\nLose 5 Runic Ward when you Block');
same(warded.mods, ['24% increased Cast Speed', 'Lose 5 Runic Ward when you Block'], 'dados do item não são mods');
// PoB keeps the range and how far into it the item rolled; the player sees the rolled number.
const rolled = (line) => pobData.parseItem(`Rarity: RARE\nRapture Spiral\nMnemonic Ring\nImplicits: 0\n${line}`).mods[0];
for (const [line, want] of [
  ['{tags:mana}{range:1}(135-154)% increased Mana', '154% increased Mana'],
  ['{range:0.111}{prefix}+(47-56) to maximum Life', '+48 to maximum Life'],
  ['{range:0,1}Adds (10-14) to (20-25) Fire Damage', 'Adds 10 to 25 Fire Damage'],
  ['{range:0.5}Adds (10-14) to (20-24) Fire Damage', 'Adds 12 to 22 Fire Damage'],
  ['{range:0.625}Flasks gain (0.25-0.33) charges per Second', 'Flasks gain 0.3 charges per Second'],
  ['{range:0}+(-15-10)% to Fire Resistance', '-15% to Fire Resistance'],
  ['{range:0.25}(-20-20)% increased Rarity of Items found', '10% reduced Rarity of Items found'],
  ['(10-20)% increased Mana', '(10-20)% increased Mana'],
]) same(rolled(line), want, line);
const versions = pobData.parseItem([
  'Rarity: UNIQUE', 'Headhunter', 'Heavy Belt', 'Version: Pre 0.2', 'Version: Current', 'Selected Version: 2', 'Base Variant: Heavy Belt', 'Variant: Pre 0.4', 'Variant: Current',
  'Selected Variant: 2', 'Has Alt Variant: true', 'Selected Alt Variant: 3', '{variant:2}Heavy Belt', 'Implicits: 2', '{variant:1}Has (1-3) Charm Slots', '{variant:2}Has 2 Charm Slots',
  '{version:1}+10 to Strength', '{version:2}+20 to Strength', '{variant:3}+30 to maximum Life', '{variant:4}+40 to maximum Life', 'Twice Corrupted',
].join('\n'));
same([versions.mods, versions.implicitCount], [['Has 2 Charm Slots', '+20 to Strength', '+30 to maximum Life'], 1], 'só as linhas da versão escolhida');
const grouped = pobData.parseItem('Rarity: UNIQUE\nMageblood\nUtility Belt\nSelected Variant Group: 1=2\nImplicits: 0\n{variant:1}{group:1}+1 to Strength\n{variant:2}{group:1}+2 to Strength');
same(grouped.mods, ['+2 to Strength'], 'só a variante escolhida do grupo');
const magic = pobData.parseItem('Rarity: MAGIC\nClinician&apos;s Silver Charm\nImplicits: 0\n35% increased Duration');
same([magic.name, magic.base, magic.mods], ["Clinician's Silver Charm", "Clinician's Silver Charm", ['35% increased Duration']], 'item mágico: base = nome');
same(pobData.parseNotes('<PathOfBuilding2><Notes>^xFF0000Fogo^7 acima de 30%\n\n\n\nfim</Notes></PathOfBuilding2>'), 'Fogo acima de 30%\n\nfim', 'notas sem cores do PoB');
same(pobData.parseNotes('<Notes>\n\t\t\n\t</Notes>'), '', 'notas vazias');

// --- PoB build with one stage (the author's Stormweaver) ---
const code = fs.readFileSync(path.join(fixtures, 'pob-zahduk.txt'), 'utf8').trim();
const xml = zlib.inflateSync(Buffer.from(code.replace(/-/g, '+').replace(/_/g, '/'), 'base64')).toString('utf8');
same(xml, fs.readFileSync(path.join(fixtures, 'pob-zahduk.xml'), 'utf8'), 'código do PoB = XML salvo');
const sorc = pobFollow.buildFromPobXml(xml, { id: 'sorc', importedAt: 1 });
same([sorc.className, sorc.ascendancy, sorc.stages.length, sorc.notes], ['Sorceress', 'Stormweaver', 1, ''], 'build do PoB sem etapas');
const st = sorc.stages[0];
same([st.groups.length, st.tree?.nodes.length, st.items.length], [12, 156, 12], 'gemas, árvore e itens da etapa única');
same(st.groups[0].gems.map((g) => g.name), ['Elemental Storm', 'Blind II', 'Cooldown Recovery II', 'Magnified Area II', 'Slow Potency', 'Execute III'], 'primeiro grupo de gemas');
const belt = st.items.find((i) => i.slot === 'belt');
same([belt?.name, belt?.base, belt?.rarity, belt?.implicitCount], ['Headhunter', 'Heavy Belt', 'unique', 2], 'cinto único');
ok(st.items.every((i) => model.SLOT_ORDER.includes(i.slot) || /^(flask|charm)\d$/.test(i.slot)), 'todos os espaços conhecidos (troca de arma fica de fora)');

// --- stage pairing by title, by position and shared single sets ---
const pairs = pobFollow.pairStages(
  [{ title: 'Act 1' }, { title: 'Act 2' }, { title: 'Endgame' }],
  [{ title: 'endgame' }, { title: 'act 1' }, { title: 'ACT 2' }],
  [{ title: 'Default' }],
);
same(
  pairs.map((p) => [p.title, p.spec.title, p.itemSet.title]),
  [
    ['Act 1', 'act 1', 'Default'],
    ['Act 2', 'ACT 2', 'Default'],
    ['Endgame', 'endgame', 'Default'],
  ],
  'junta árvore pelo título e divide o conjunto único de itens',
);
same(
  pobFollow.pairStages([{ title: 'A' }, { title: 'B' }], [{ title: 'x' }, { title: 'y' }], []).map((p) => [p.spec.title, p.itemSet]),
  [
    ['x', null],
    ['y', null],
  ],
  'sem título igual, junta pela posição',
);
same(pobFollow.pairStages([{ title: 'A' }], [{ title: '1' }, { title: '2' }, { title: '3' }], []).length, 3, 'a lista mais longa manda');
// Maxroll Ice Shot Amazon: 5 skill steps, 3 trees and one gear set, titles that never match.
same(
  pobFollow
    .pairStages(
      [1, 6, 15, 31, 55].map((level) => ({ title: `Level ${level}`, level })),
      [
        { title: 'Early Campaign', level: 1 },
        { title: 'Campaign', level: 48 },
        { title: 'Endgame', level: 65 },
      ],
      [{ title: 'Campaign', level: 1 }],
    )
    .map((p) => [p.spec?.title, p.itemSet?.title]),
  [
    ['Early Campaign', 'Campaign'],
    ['Early Campaign', 'Campaign'],
    ['Early Campaign', 'Campaign'],
    ['Early Campaign', 'Campaign'],
    ['Campaign', 'Campaign'],
  ],
  'contagens diferentes: árvore pelo nível da etapa',
);
// Maxroll Lightning Arrow leveling: 5 acts, 2 trees with other names, gear only for Act 1 and Act 3.
same(
  pobFollow
    .pairStages(
      ['Act 1', 'Act 2', 'Act 3', 'Act 4', 'Act 5 / End of Campaign'].map((title) => ({ title })),
      [{ title: 'Damage First' }, { title: 'Movement Speed Early' }],
      [{ title: 'Act 1' }, { title: 'Act 3' }],
    )
    .map((p) => [p.spec?.title, p.itemSet?.title]),
  [
    ['Damage First', 'Act 1'],
    ['Damage First', 'Act 1'],
    ['Damage First', 'Act 3'],
    ['Damage First', 'Act 3'],
    ['Damage First', 'Act 3'],
  ],
  'contagens diferentes sem nível: a etapa repete a árvore e os itens da anterior',
);
// PoB: 4 skill sets, 2 trees, 3 item sets; only "Endgame" has the same title everywhere.
same(
  pobFollow
    .pairStages(
      [{ title: 'Act 1' }, { title: 'Act 2' }, { title: 'Act 3' }, { title: 'Endgame' }],
      [{ title: 'Endgame' }, { title: 'Leveling' }],
      [{ title: 'Early' }, { title: 'Mid' }, { title: 'Endgame' }],
    )
    .map((p) => [p.spec?.title, p.itemSet?.title]),
  [
    ['Leveling', 'Early'],
    ['Leveling', 'Early'],
    ['Leveling', 'Early'],
    ['Endgame', 'Endgame'],
  ],
  'PoB com contagens diferentes: começa no primeiro conjunto sem dono e não usa o do endgame antes',
);

// --- Portuguese names of uniques and bases with an apostrophe (PoE2DB addresses drop it) ---
{
  const names = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/names-pt.json'), 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/item-catalog.json'), 'utf8'));
  const withApostrophe = [...new Set(Object.values(catalog.uniques).map((u) => u.name))].filter((n) => n.includes("'"));
  const missing = withApostrophe.filter((n) => !names.uniques[n]);
  ok(missing.length <= 1, `únicos com apóstrofo sem nome em português: ${missing.length} (${missing.slice(0, 5).join(', ')})`);
  same([names.uniques["Alpha's Howl"], names.bases["Scout's Vest"]], ['Uivo do Alfa', 'Colete do Batedor'], 'chave com apóstrofo, como o jogo escreve');
}

// --- current stage by level ---
const areas = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/areas.json'), 'utf8')).areas;
const acts = stage.actStarts(areas);
same([acts.get(1), acts.get(2), acts.get(3), acts.get(4), acts.get(5), acts.get(6)], [1, 13, 28, 40, 49, 56], 'nível de início de cada ato (areas.json)');
const mk = (title, extra = {}) => ({ ...model.makeStage({ title, groups: [{ label: '', enabled: true, gems: [{ name: title, support: false, level: 1, gameId: '' }] }] }), ...extra });
const mob = [mk('Até level 14'), mk('Do 15 ao 30'), mk('Do 31 ao 51'), mk('59+'), mk('Early Endgame'), mk('Medium Budget')];
same([0, 1, 14, 15, 30, 31, 58, 59, 90].map((lv) => stage.currentStageIndex(mob, lv, acts)), [0, 0, 0, 1, 1, 2, 2, 3, 3], 'etapa de cada nível');
same(stage.currentStageIndex(mob, null, acts), 0, 'sem nível: primeira etapa');
same(stage.currentStageIndex([], 10, acts), -1, 'sem etapas');
same(stage.nextStageStart(mob, 20, acts), 31, 'próxima etapa');
same(stage.nextStageStart(mob, 70, acts), null, 'sem próxima etapa');
const byAct = [mk('Act 1 {1}'), mk('Act 2 {2}'), mk('Act 3 {3}'), mk('Interludes+ {5}')];
same([1, 12, 13, 27, 28, 48, 49, 60].map((lv) => stage.currentStageIndex(byAct, lv, acts)), [0, 0, 1, 1, 2, 2, 3, 3], 'etapa pelo ato');
const typed = [mk('Act 1'), mk('Medium Budget', { userLevel: 70 })];
same(stage.currentStageIndex(typed, 75, acts), 1, 'nível digitado pelo jogador vale');
same(stage.enteredStage(mob, 14, 15, acts), 1, 'subir 14 → 15 entra na etapa 2');
same(stage.enteredStage(mob, 15, 16, acts), null, 'subir dentro da etapa não avisa');
same(stage.enteredStage(mob, null, 15, acts), null, 'primeiro nível lido não avisa');
same(stage.enteredStage(mob, 30, 29, acts), null, 'nível menor (outro personagem) não avisa');

// --- act entered (log areas) and the endgame stage ---
same(model.levelHints('Act 4+'), { level: null, act: 4 }, '"Act 4+" é o ato 4, não o nível 4');
same(model.levelHints('Level 29-58+ (Act 3+)'), { level: 29, act: 3 }, 'nível e ato juntos');
same(
  ['g2_town', 'G3_1', 'P1_2', 'MapBluff', 'g_endgame_town', 'HideoutFelled', 'Abyss_1', ''].map(stage.areaAct),
  [2, 3, 5, 9, 9, null, null, null],
  'ato de cada área (interlúdio = 5, mapas e cidade do endgame = endgame)',
);
same(stage.currentStageIndex(mob, { level: 70, act: 4 }, acts), 3, 'nível 70 ainda na campanha: etapa do 59+');
same(stage.currentStageIndex(mob, { level: 70, act: 9 }, acts), 4, 'no endgame: primeira etapa de endgame sem nível');
same(stage.enteredStage(mob, { level: 70, act: 5 }, { level: 70, act: 9 }, acts), 4, 'entrar no endgame avisa');
same(stage.enteredStage(mob, { level: 70, act: 9 }, { level: 71, act: 9 }, acts), null, 'subir de nível no endgame não avisa de novo');
const vault = [mk('Act 1'), mk('Act 2'), mk('Act 3'), mk('Act 4+'), mk('Early Endgame'), mk('Endgame')];
same(
  [{ level: 20, act: 1 }, { level: 12, act: 2 }, { level: 40, act: 3 }, { level: 44, act: 4 }, { level: 55, act: 5 }, { level: 66, act: 9 }].map((p) => stage.currentStageIndex(vault, p, acts)),
  [0, 1, 2, 3, 3, 4],
  'etapa pelo ato em que o personagem entrou (não pelo nível)',
);
same([4, 13, 28, 41].map((lv) => stage.currentStageIndex(vault, lv, acts)), [0, 1, 2, 3], 'sem área lida: ato pelo nível, como antes');
same(stage.enteredStage(vault, { level: 14, act: 1 }, { level: 14, act: 2 }, acts), 1, 'entrar no ato 2 avisa');
same(stage.enteredStage(vault, { level: 14, act: 1 }, { level: 15, act: 1 }, acts), null, 'nível sem trocar de ato não avisa numa build por ato');
const maxroll = [mk('Campaign: Act 4'), mk('Campaign: Act 5 / End of Campaign'), mk('Maps', { level: 65 })];
same([{ level: 50, act: 4 }, { level: 52, act: 5 }, { level: 66, act: 9 }].map((p) => stage.currentStageIndex(maxroll, p, acts)), [0, 1, 2], 'ato 5 = interlúdios');
const twoEnd = [mk('Act 1'), mk('ENDGAME (FULL LIFE)'), mk('ENDGAME (LOW LIFE)')];
same(stage.currentStageIndex(twoEnd, { level: 80, act: 9 }, acts), 1, 'só a primeira etapa de endgame avança sozinha');
const late = [mk('Act 1'), mk('Early Endgame'), mk('Level 90+')];
same([{ level: 70, act: 9 }, { level: 92, act: 9 }].map((p) => stage.currentStageIndex(late, p, acts)), [1, 2], 'etapa de endgame não fica na frente de uma etapa de nível depois dela');
const swap = [mk('Do 52 ao 58'), mk('59+'), mk('59+ Flameblast Swap (Opcional)')];
same(stage.currentStageIndex(swap, 60, acts), 1, 'mesmo nível: a etapa opcional não toma o lugar da principal');
const seq = [mk('Campaign: Level 2: Clearfell'), mk('Campaign: Level 3: Defeat Devourer'), mk('Campaign: Level 3 to 5')];
same(stage.currentStageIndex(seq, 4, acts), 2, 'mesmo nível em sequência: vale a última');

// --- stages the creator listed out of order (titles of three library builds) ---
same(['Interludes', 'Interlúdios', 'Interlude 1', 'Act 4 / Interludes', 'Interludes (Level 60)'].map((t) => model.levelHints(t)).map((h) => [h.level, h.act]), [[null, 5], [null, 5], [null, 5], [null, 4], [60, 5]], 'interlúdios = ato 5');
const titles = (list) => list.map((t) => mk(t));
const oil = titles(['Endgame (crit and CI)', 'Act 1 (before Rend)', 'Act 1 (Rend swap)', 'Act 2-3 (before oil barrage)', 'Act 3+ (oil barrage NO tier 4 support)', 'Act 4 (oil barrage Tier 4 supports)', 'Interludes', 'Weapon swap setup', 'Early maps']);
const giga = titles(['Mirror Tier Investment', 'High Investment - Giga Bonk', 'Late Endgame Falling Thunder + Ailiths (Budget)', 'Act 1', 'Act 2', 'Act 3', 'Act 4 - Hollow Form Temp Swap', 'Interludes', 'Early Endgame - Ailiths Chimes', 'Mid Endgame - Chaos Inoculation Swap']);
const tactician = titles(['Spear Stage 0', 'Stage 1', 'Stage 2', 'Stage 3', 'Stage 4', 'Act 1', 'Act 2', 'Act 3', 'Act 4', 'Act 5-6']);
const walk = [{ level: 1, act: 1 }, { level: 16, act: 2 }, { level: 32, act: 3 }, { level: 45, act: 4 }, { level: 50, act: 5 }, { level: 58, act: 6 }, { level: 65, act: 9 }, { level: 92, act: 9 }];
const walked = (list) => walk.map((p) => stage.currentStageIndex(list, p, acts));
same(walked(oil), [1, 3, 4, 5, 6, 6, 8, 8], 'endgame no começo da lista: a etapa de mapas depois dos atos entra no endgame');
same(walked(giga), [3, 4, 5, 6, 7, 7, 8, 8], 'endgame no começo da lista: "Early Endgame" entra no endgame');
same(walked(tactician), [5, 6, 7, 8, 9, 9, 9, 9], 'títulos que não dizem endgame: fica na última etapa de ato');
const shown = (list) => stage.progressionOrder(list).map((s) => list.indexOf(s));
same(shown(giga), [3, 4, 5, 6, 7, 8, 9, 2, 1, 0], 'na tela: campanha primeiro e o endgame do mais barato ao mais caro');
same(shown(oil), [1, 2, 3, 4, 5, 6, 7, 8, 0], 'na tela: a única etapa de endgame da frente vai para o fim');
same(shown(tactician), [5, 6, 7, 8, 9, 0, 1, 2, 3, 4], 'na tela: etapas numeradas mantêm a ordem do criador');
same(shown(titles(['Early Endgame', 'Late Endgame', 'Act 1'])), [2, 0, 1], 'na tela: endgame que já vem do barato ao caro não inverte');
for (const l of [mob, byAct, vault, swap, titles(['Endgame', 'Rich'])]) same(shown(l), l.map((_, i) => i), 'na tela: lista já em ordem, ou sem campanha, não muda');
same(shown(giga.map((s, i) => (i === 0 ? { ...s, userLevel: 10 } : s))), shown(giga), 'na tela: nível digitado não muda a ordem');
same(walked(stage.progressionOrder(giga)), [0, 1, 2, 3, 4, 4, 5, 5], 'a etapa atual é a mesma depois de ordenar');
same(walked(stage.progressionOrder(oil)), [0, 2, 3, 4, 5, 5, 7, 7], 'a etapa atual da Oil Barrage é a mesma depois de ordenar');
same(shown(titles(['Leveling', 'Level 40', 'Endgame'])), [0, 1, 2], 'na tela: "Leveling" sem nível continua no começo');
same(shown(titles(['1-20 points', 'Level 30-50', 'Endgame'])), [0, 1, 2], 'na tela: etapa de começo com o número de pontos continua no começo');
same(shown(titles(['98 points', 'Act 1', 'Act 2'])), [1, 2, 0], 'na tela: a build pronta com o número de pontos vai para o fim');
same(shown(titles(['4-link start', 'Level 30-50', 'Endgame'])), [0, 1, 2], 'na tela: etapa de começo com poucos links continua no começo');
for (const t of ['5 Link Endgame', '6 link mirror tier', '6 links', '4 link late game']) same(shown(titles([t, 'Act 1', 'Act 2'])), [1, 2, 0], `na tela: "${t}" é a build pronta, vai para o fim`);
// The stage is chosen in the creator's order and shown in the order it is played.
for (const l of [oil, giga, tactician, mob, vault, ...['Endgame', 'Endgame (50+ div)', 'Endgame T15+'].map((t) => titles([t, 'Act 1', 'Act 2', 'Act 3', 'Act 4', 'Interludes', 'Early maps (Level 65+)', 'Level 80+']))]) {
  const played = stage.progressionOrder(l);
  same(walk.map((p) => played[stage.currentStageIndex(played, p, acts, l)].title), walked(l).map((i) => l[i].title), `"${l[0].title}" primeiro: a ordem da tela não troca a etapa atual`);
}
{
  const l = titles(['Endgame (50+ div)', 'Act 1', 'Act 2', 'Early maps (Level 65+)', 'Level 80+']);
  const played = stage.progressionOrder(l);
  const at = (level, act) => played[stage.currentStageIndex(played, { level, act }, acts, l)].title;
  same([at(66, 9), at(82, 9), at(null, null)], ['Early maps (Level 65+)', 'Level 80+', 'Act 1'], 'endgame com preço no começo da lista não toma o lugar das etapas de nível; sem nível, a primeira da tela');
  same(played[stage.enteredStage(played, { level: 79, act: 9 }, { level: 80, act: 9 }, acts, l)]?.title, 'Level 80+', 'e o aviso sai ao chegar na etapa de nível');
  const byLevel = titles(['Endgame', 'Level 20', 'Level 40']);
  const levels = stage.progressionOrder(byLevel);
  same([[19, 20], [39, 40]].map(([a, b]) => stage.enteredStage(levels, a, b, acts, byLevel)), [null, 1], 'aviso com o endgame no começo da lista: só ao mudar de etapa');
}
const endFirst = titles(['Endgame', 'Act 1', 'Act 2']);
same(walked(endFirst).slice(-2), [0, 0], 'única etapa de endgame antes dos atos também entra no endgame');
same([10, 40, 70].map((level) => stage.currentStageIndex(titles(['Endgame', 'Do 1 ao 30', 'Do 31 ao 59']), { level, act: level < 60 ? 2 : 9 }, acts)), [1, 2, 0], 'endgame antes de etapas de nível da campanha');
same(stage.enteredStage(oil, { level: 64, act: 6 }, { level: 64, act: 9 }, acts), 8, 'entrar no endgame avisa mesmo fora de ordem');
const base = (list, i) => { const at = stage.previousStageIndex(list, i, acts); return at < 0 ? null : at; };
same(oil.map((_, i) => base(oil, i)), [null, null, 1, 1, 3, 4, 5, 6, 6], 'compara com a etapa anterior na progressão (ato 1 não tem)');
same([3, 4, 6, 7, 8, 9].map((i) => base(giga, i)), [null, 3, 5, 6, 7, 8], '"Temp Swap" sozinha no ato 4 serve de base');
same([0, 1, 5, 6].map((i) => base(tactician, i)), [null, 0, null, 5], 'ato 1 depois das etapas de endgame não tem anterior');
const gemling = titles(['Do 52 ao 58', '59+', '59+ Flameblast Swap (Opcional)', 'Early Endgame (Grenades)', 'Mid Endgame (Grenades)']);
same(gemling.map((_, i) => base(gemling, i)), [null, 0, 1, 1, 3], 'etapa opcional não serve de base');
same([['Leveling', 'Endgame'], ['Campaign', 'Maps'], ['Leveling', 'Early Endgame', 'Late Endgame']].map((l) => base(titles(l), l.length - 1)), [0, 0, 1], 'endgame sem nível compara com a etapa de antes');
same(base(titles(['Level 10', 'Budget (Optional)', 'Rich']), 2), 0, 'sem posição: a de cima na lista que não é opcional');
const typedEnd = gemling.map((x, i) => (i === 3 ? { ...x, userLevel: 68 } : x));
same([66, 68].map((level) => stage.currentStageIndex(typedEnd, { level, act: 9 }, acts)), [1, 3], 'nível posto à mão no endgame não pula para a etapa seguinte');

same([[1, 13], [13, 28], [59, 60], [59, 59], [60, null]].map(([a, b]) => stage.lastLevel(a, b)), [12, 27, null, null, null], 'a etapa acaba um nível antes da próxima');

// --- what changed between stages ---
const a = { ...mk('a'), groups: [{ label: '', enabled: true, gems: [{ name: 'Ice Shot', support: false, level: 1, gameId: '' }, { name: 'Pierce I', support: true, level: 1, gameId: '' }] }], tree: { version: '0_5', nodes: [1, 2] } };
const b = { ...mk('b'), groups: [{ label: '', enabled: true, gems: [{ name: 'Ice Shot', support: false, level: 1, gameId: '' }, { name: 'Chain', support: true, level: 1, gameId: '' }] }], tree: { version: '0_5', nodes: [1, 2, 3, 4] } };
same(stage.diffStages(a, b), { addedGems: ['Chain'], removedGems: ['Pierce I'], addedNodes: 2 }, 'o que mudou da etapa anterior');
same(stage.diffStages(null, b), { addedGems: [], removedGems: [], addedNodes: 0 }, 'primeira etapa não tem diferença');

// --- one build for the whole app: followed build = Upgrader build (PoB file), Caps / Alt+T sets ---
const followPob = require('../main/src/follow/follow-pob.cjs');
const mobalytics = require('../main/src/follow/import-mobalytics.cjs');
ok(pobFollow.pobXmlOf(sorc) === xml, 'build do PoB guarda o XML para o Upgrader');
const mobDoc = (f) => JSON.parse(fs.readFileSync(path.join(fixtures, f), 'utf8')).document;
const mobWithPob = mobalytics.buildFromMobalyticsDoc(mobDoc('mobalytics-public-many-stages.json'), { id: 'm1' });
ok(mobWithPob.stages.length > 1 && pobFollow.pobXmlOf(mobWithPob).startsWith('<'), 'Mobalytics com PoB: etapas do site e PoB para o Upgrader');
same(pobFollow.pobXmlOf(mobalytics.buildFromMobalyticsDoc(mobDoc('mobalytics-public-act-titles.json'), { id: 'm2' })), '', 'Mobalytics sem PoB: sem build no Upgrader');

const twoStages = { ...pobFollow.buildFromPobXml(xml, { id: 'p1' }) };
const typedBuild = { ...twoStages, name: 'Minha Sorc', stages: twoStages.stages.map((s) => ({ ...s, userLevel: 42 })), pob: { profileId: 'pob-1', xmlPath: 'C:/x/b.xml', mtimeMs: 1 } };
const again = followPob.refreshFromXml(typedBuild, xml.replace('Elemental Storm', 'Spark'), 2);
same([again.name, again.stages[0].userLevel, again.pob.mtimeMs, again.pob.profileId], ['Minha Sorc', 42, 2, 'pob-1'], 'PoB editado: nome, nível digitado e ligação continuam');
ok(again.stages[0].groups[0].gems[0].name === 'Spark', 'PoB editado: etapas lidas de novo');

{
  // Marks follow the stage, not its place in the list.
  const st = (id, title, over = {}) => ({ id, title, userLevel: null, skipped: false, ...over });
  const old = [st('1', 'Leveling'), st('2', 'Hybrid branch', { skipped: true }), st('3', 'Endgame', { userLevel: 65 })];
  const marks = (list, kind = 'pob') => followPob.keepMarks(list, old, kind).map((s) => [s.title, s.userLevel, s.skipped]);
  same(marks([st('1', 'Campaign start'), st('2', 'Leveling'), st('3', 'Hybrid branch'), st('4', 'Endgame')]), [['Campaign start', null, false], ['Leveling', null, false], ['Hybrid branch', null, true], ['Endgame', 65, false]], 'marcas: etapa nova no começo');
  same(marks([st('1', 'Hybrid branch'), st('2', 'Endgame')]), [['Hybrid branch', null, true], ['Endgame', 65, false]], 'marcas: primeira etapa apagada');
  same(marks([st('1', 'Leveling'), st('2', 'Ramo híbrido'), st('3', 'Endgame')]), [['Leveling', null, false], ['Ramo híbrido', null, true], ['Endgame', 65, false]], 'marcas: etapa que mudou de nome');
  same(marks([st('1', ''), st('2', ''), st('3', '')]).map((m) => m.slice(1)), [[null, false], [null, true], [65, false]], 'marcas: etapas sem nome vão pela posição');
  const twins = [st('1', 'Swap', { userLevel: 30 }), st('2', 'Swap', { userLevel: 60 })];
  same(followPob.keepMarks([st('1', 'Swap'), st('2', 'Swap')], twins, 'pob').map((s) => s.userLevel), [30, 60], 'marcas: dois nomes iguais vão pela posição');
  same(marks([st('2', 'Endgame'), st('3', 'Outro nome')], 'mobalytics'), [['Endgame', null, true], ['Outro nome', 65, false]], 'marcas: Mobalytics tem código próprio por etapa');
}

{
  // Alt+T right after a stage is added in PoB2: the main window still shows the old list, in another order.
  const list = (...names) => names.map((title, i) => ({ ...mk(title), id: String(i + 1) }));
  const shownBuild = { id: 'b', stages: stage.progressionOrder(list('Endgame', 'Act 1', 'Act 2')) };
  const opens = (stages, at, id = 'b') => { const b = followPob.inShownOrder({ id, stages }, shownBuild); return b.stages[followPob.shownStage(b, shownBuild, at)]?.title; };
  same([0, 1, 2].map((at) => opens(list('Endgame', 'Act 1', 'Act 2', 'Act 3'), at)), ['Act 1', 'Act 2', 'Endgame'], 'Alt+T com etapa nova no PoB2: abre na etapa que estava na tela');
  same([0, 1, 2].map((at) => opens(list('Endgame', 'Act 1', 'Act 2'), at)), ['Act 1', 'Act 2', 'Endgame'], 'Alt+T sem etapa nova: a etapa da tela');
  same([opens(list('Endgame', 'Ato 1', 'Ato 2', 'Ato 3'), 1), opens(list('Endgame', 'Act 1'), 1, 'outra')], ['Ato 1', 'Act 1'], 'etapa que mudou de nome, ou outra build: pela posição');
}

const mobLinked = { ...mobWithPob, pob: { profileId: 'm1', xmlPath: 'C:/x/m.xml', mtimeMs: 1 } };
const mobAgain = followPob.refreshFromXml(mobLinked, xml, 9);
same([mobAgain.stages.length, mobAgain.pob.mtimeMs], [mobWithPob.stages.length, 9], 'Mobalytics com PoB: PoB editado não troca as etapas do site');

const prof = followPob.fromProfile({ id: 'pob-9', name: 'Do Upgrader', xmlPath: 'C:/x/u.xml' }, xml, { id: 'f9', importedAt: 5, mtimeMs: 7 });
same([prof.id, prof.name, prof.source.kind, prof.pob], ['f9', 'Do Upgrader', 'pob', { profileId: 'pob-9', xmlPath: 'C:/x/u.xml', mtimeMs: 7 }], 'escolher no Upgrader segue a build');

const sets = followPob.toBuildData({ id: 'b', name: 'B', className: 'Ranger', ascendancy: 'Deadeye', stages: [mob[0], { ...mob[1], tree: { version: '', nodes: [1, 2] } }, mob[2]] }, 2, (n) => `Etapa ${n}`);
same(sets.skillSets.map((x) => [x.id, x.active]), [[1, false], [2, false], [3, true]], 'Caps: um conjunto por etapa, começando na etapa do nível');
same(sets.treeSpecs.map((t) => [t.id, t.active, t.treeVersion]), [[2, true, '']], 'Alt+T: árvore da etapa do nível ou a última antes dela');
same(followPob.toBuildData({ id: 'b', name: 'B', className: '', ascendancy: '', stages: [{ ...mob[0], title: '' }] }, -1, (n) => `Etapa ${n}`).skillSets[0].title, 'Etapa 1', 'etapa sem título ganha nome');

ok(followPob.pobPathAllowed('C:/app/pob-builds/follow-x.xml', [], 'C:/app/pob-builds'), 'lê PoB da pasta do app');
ok(followPob.pobPathAllowed('D:/PoB/Builds/Minha.xml', [{ xmlPath: 'D:/PoB/Builds/Minha.xml' }], 'C:/app/pob-builds'), 'lê PoB que o jogador adicionou');
ok(!followPob.pobPathAllowed('C:/Windows/win.ini', [], 'C:/app/pob-builds'), 'não lê outro arquivo');
ok(!followPob.pobPathAllowed('C:/outra/b.xml', [{ xmlPath: 'C:/x/b.xml' }], 'C:/app/pob-builds'), 'não lê XML fora da lista');

// --- skipped stages (branches of the build the player does not take) ---
const sk = [mob[0], { ...mob[1], skipped: true }, mob[2], mob[3]];
same([20, 40].map((lv) => stage.currentStageIndex(sk, lv, acts)), [0, 2], 'etapa pulada nunca é a atual');
same(stage.nextStageStart(sk, 10, acts), mob[2].level ?? stage.stageStart(mob[2], acts), 'próxima etapa ignora a pulada');
same(stage.previousStageIndex(sk, 2, acts), 0, 'compara com a etapa antes da pulada');
same(stage.enteredStage(sk, 14, 15, acts), null, 'subir para uma etapa pulada não avisa');
const skSets = followPob.toBuildData({ id: 'b', name: 'B', className: '', ascendancy: '', stages: sk }, 1, (n) => `Etapa ${n}`);
same([skSets.skillSets.length, skSets.skillSets.findIndex((x) => x.active)], [3, 1], 'Caps sem a etapa pulada, na etapa do card');
const store = require('../main/src/follow/follow-store.cjs');
const skBuild = { id: 'sk1', stages: mob.map((x, i) => ({ ...x, id: 's' + i, skipped: false })) };
same(store.withStageSkip(skBuild, 's1', true)?.stages.map((x) => x.skipped), mob.map((_, i) => i === 1), 'pular uma etapa');
same(store.withStageSkip(skBuild, 'nada', true), null, 'pular etapa que não existe');
const oneLeft = { id: 'o', stages: [{ id: 'a', skipped: true }, { id: 'b', skipped: false }] };
same([store.withStageSkip(oneLeft, 'b', true), store.withStageSkip(oneLeft, 'a', false)?.stages[0].skipped], [null, false], 'a última etapa não pode ser pulada');

// --- notice: new supports grouped by skill ---
const ng = (name, support = false) => ({ name, support, level: null, gameId: '' });
const ns = (groups) => ({ groups: groups.map((gems) => ({ label: '', enabled: true, gems })) });
const before = ns([[ng('Explosive Grenade'), ng('Multishot I', true)], [ng('Herald of Ash')]]);
const after = ns([[ng('Explosive Grenade'), ng('Multishot II', true), ng('Short Fuse I', true)], [ng('Herald of Ash')], [ng('Oil Grenade'), ng('Brutality I', true)], [ng('Pounce'), ng('Multishot II', true)]]);
same(stage.noticeGroups(before, after), [
  { skill: 'Oil Grenade', isNew: true, supports: ['Brutality I'] },
  { skill: 'Pounce', isNew: true, supports: ['Multishot II'] },
  { skill: 'Explosive Grenade', isNew: false, supports: ['Multishot II', 'Short Fuse I'] },
], 'aviso: skills novas primeiro, suportes novos de cada skill, skill sem mudança fica fora');
same(stage.noticeGroups(null, after), [], 'aviso: primeira etapa não tem grupos');
const twoLinks = ns([[ng('Explosive Grenade'), ng('Multishot I', true)], [ng('Explosive Grenade'), ng('Short Fuse I', true)], [ng('Herald of Ash')]]);
const offGroup = { groups: [...twoLinks.groups, { label: 'Swap', enabled: false, gems: [ng('Flame Blast'), ng('Brutality I', true)] }] };
same(stage.noticeGroups(twoLinks, offGroup), [], 'aviso: grupo desligado no PoB não conta como novo');
same([stage.diffStages(twoLinks, offGroup).addedGems, stage.diffStages(offGroup, twoLinks).removedGems], [[], []], 'grupo desligado não entra nem sai');
const turnedOff = { groups: twoLinks.groups.map((g, i) => (i === 2 ? { ...g, enabled: false } : g)) };
same(stage.diffStages(twoLinks, turnedOff).removedGems, ['Herald of Ash'], 'grupo que foi desligado conta como saída');
same(stage.noticeGroups(before, twoLinks), [{ skill: 'Explosive Grenade', isNew: false, supports: ['Short Fuse I'] }], 'aviso: mesma skill em dois grupos junta os suportes');

// --- Alt+B card: the same stage as the main window ---
const view = await import('../renderer/src/web/builds/follow/card/follow-card-view.ts');
const lv = (level) => ({ groups: [], level, act: null, userLevel: null, title: '' });
const order = [lv(1), lv(15), lv(30), lv(null), lv(59)];
const startsOf = order.map((x) => stage.stageStart(x, acts));
for (const level of [null, 1, 14, 15, 29, 30, 58, 59, 90]) {
  same(view.levelStageIndex(startsOf, level), stage.currentStageIndex(order, level, acts), `card e janela na mesma etapa no nível ${level}`);
}
same([view.nextStart(startsOf, 1), view.nextStart(startsOf, 4), view.nextStart(startsOf, 3)], [30, null, null], 'card: próximo nível de etapa');
same([view.stageProgress(15, 30, 15), view.stageProgress(15, 30, 22.5), view.stageProgress(15, 30, 40), view.stageProgress(15, null, 20)], [0, 0.5, 1, null], 'card: barra da etapa');
same([view.gemColor('red'), view.gemColor('purple'), view.gemColor(undefined)], ['red', 'white', 'white'], 'card: cor da gema');

{
  const kept = gemling;
  const bases = kept.map((_, i) => stage.previousStageIndex(kept, i, acts));
  same(view.stageChange(kept, 3, bases[3]).removed, ['59+'], 'card: "Early Endgame" compara com a 59+, não com a opcional');
  same(view.stageChange(kept, 0, bases[0]).removed, [], 'card: sem etapa anterior nada sai');
  const treed = kept.map((x, i) => (i === 1 ? x : { ...x, tree: { version: '', nodes: [i] } }));
  const specs = followPob.toBuildData({ id: 'b', name: 'B', className: '', ascendancy: '', stages: treed }, 3, (n) => `Etapa ${n}`, bases).treeSpecs;
  same(specs.map((t) => [t.id, t.baseId]), [[1, null], [3, 1], [4, 1], [5, 4]], 'Alt+T: compara com a árvore da etapa anterior; etapa sem árvore usa a de antes dela');
  same(followPob.toBuildData({ id: 'b', name: 'B', className: '', ascendancy: '', stages: treed }, 3, String).treeSpecs.every((t) => t.baseId === undefined), true, 'Alt+T: sem dado da janela principal, a árvore anterior');
  // The file keeps the creator's order, the index comes from the screen.
  const saved = { id: 'g', name: 'G', className: '', ascendancy: '', stages: giga.map((x, i) => ({ ...x, id: `s${i}`, skipped: i === 1, tree: { version: '', nodes: [i] } })) };
  const played = stage.progressionOrder(saved.stages).filter((x) => !x.skipped);
  const playedBases = played.map((_, i) => stage.previousStageIndex(played, i, acts));
  const opened = followPob.toBuildData(followPob.inShownOrder(saved, { id: 'g', stages: played }), 0, String, playedBases);
  same([opened.skillSets, opened.treeSpecs].map((l) => l.find((x) => x.active).title), ['Act 1', 'Act 1'], 'Caps e Alt+T abrem na etapa que está na tela');
  same(opened.treeSpecs.map((t) => t.title), played.map((x) => x.title), 'Caps e Alt+T: etapas na ordem da tela, sem as puladas');
  same(opened.treeSpecs.slice(0, 2).map((t) => t.baseId), [null, 1], 'Alt+T: "Act 2" compara com "Act 1"');
  same(followPob.inShownOrder(saved, { id: 'outra', stages: played }) === saved, true, 'tela ainda com outra build: fica a ordem do arquivo');
  same(saved.stages[0].id, 's0', 'a build salva não muda');
}

// --- what the main window sends to the card and the notice ---
const payloads = require('../main/src/follow/follow-payloads.cjs');
const followTrade = require('../main/src/follow/follow-trade.cjs');
const followTradeUrl = await import('../renderer/src/web/builds/follow/follow-item-trade-url.ts');
const uniqueBelt = { name: 'Headhunter', base: 'Heavy Belt', rarity: 'unique' };
for (const [item, label] of [
  [uniqueBelt, 'único'],
  [{ name: 'Phoenix Dome', base: 'Goliath Greathelm', rarity: 'rare' }, 'raro'],
  [{ name: 'Topaz Ring', base: 'Topaz Ring', rarity: 'normal' }, 'comum'],
  [{ name: 'Seething Transcendent Life Flask of the Copious', base: 'Seething Transcendent Life Flask of the Copious', rarity: 'magic' }, 'mágico sem base'],
]) {
  same(followTrade.followItemTradeUrl(item, 'Standard', 'en'), followTradeUrl.followItemTradeUrl(item, 'Standard', 'en'), `busca no mercado (${label}): JS do app = TS do navegador`);
}
same(
  followTrade.followItemTradeUrl(uniqueBelt, 'Dawn of the Hunt', 'pt'),
  followTradeUrl.followItemTradeUrl(uniqueBelt, 'Dawn of the Hunt', 'pt'),
  'busca no mercado: liga e idioma iguais nas duas pontes',
);
same(
  followTrade.followItemTradeUrl(uniqueBelt, 'Dawn of the Hunt', 'pt'),
  'https://pathofexile2.com/br/trade/search/poe2/Dawn%20of%20the%20Hunt?q=%7B%22query%22%3A%7B%22status%22%3A%7B%22option%22%3A%22securable%22%7D%2C%22stats%22%3A%5B%7B%22type%22%3A%22and%22%2C%22filters%22%3A%5B%5D%7D%5D%2C%22name%22%3A%22Headhunter%22%2C%22type%22%3A%22Heavy%20Belt%22%7D%2C%22sort%22%3A%7B%22price%22%3A%22asc%22%7D%7D',
  'busca no mercado: endereço novo do site de trade (pathofexile2.com) em português',
);
same(
  [followTrade.buildFollowItemTradeQuery({ name: 'Phoenix Dome', base: 'Goliath Greathelm', rarity: 'rare' }), followTrade.buildFollowItemTradeQuery(uniqueBelt)],
  [
    { query: { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }], type: 'Goliath Greathelm', filters: { type_filters: { filters: { rarity: { option: 'rare' } } } } }, sort: { price: 'asc' } },
    { query: { status: { option: 'securable' }, stats: [{ type: 'and', filters: [] }], name: 'Headhunter', type: 'Heavy Belt' }, sort: { price: 'asc' } },
  ],
  'busca no mercado: consulta Trade2 de raro (por base) e único (por nome)',
);
const clean = payloads.cleanFollowNotice({ level: '22', fromLevel: null, toLevel: '', addedNodes: -3, addedGems: ['A', 5], groups: [null, { skill: 'X', isNew: 'yes', supports: 'no' }], buildName: 'x'.repeat(500) });
same([clean.level, clean.fromLevel, clean.toLevel, clean.addedNodes, clean.addedGems, clean.groups, clean.buildName.length], [22, 22, null, 0, ['A', '5'], [{ skill: 'X', isNew: false, supports: [] }], 200], 'aviso: dados limpos');
same([payloads.cleanFollowNotice(null), payloads.cleanFollowNotice({ level: null }), payloads.cleanFollowNotice({ level: 'abc' })], [null, null, null], 'aviso: sem nível é recusado');
same(payloads.cleanFollowNotice({ level: 30, fromLevel: 29.6, toLevel: 44 }).toLevel, 44, 'aviso: faixa de níveis');
const many = Array.from({ length: payloads.MAX_STAGES + 1 }, () => ({}));
same(
  [{ build: null, starts: [], bases: [] }, { build: { stages: [] }, starts: [], bases: [] }, { build: { stages: many }, starts: [], bases: [] }, { build: null }, null, { build: 'x', starts: [], bases: [] }].map(payloads.validCardState),
  [true, true, false, false, false, false],
  'card: estado aceito só quando faz sentido',
);

// --- upgrade priority ranking & minimum price helpers ---
const prio = await import('../renderer/src/web/builds/follow/follow-item-priority.ts');
const priceUtil = await import('../renderer/src/web/builds/follow/follow-item-price.ts');
const pUniq = prio.itemPriority({ slot: 'weapon', name: "Tyranny's Grip", base: 'Ironhead Spear', rarity: 'unique', mods: [] }, true);
const pHelm = prio.itemPriority({ slot: 'helmet', name: 'Budget', base: '', rarity: 'rare', mods: ['+70 to maximum Life', '+2 to Level of all Minion Skills'] }, true);
const pBody = prio.itemPriority({ slot: 'body', name: 'Early', base: '', rarity: 'rare', mods: ['+41 to Spirit', '+25% to Cold Resistance'] }, true);
const pRing = prio.itemPriority({ slot: 'ring1', name: 'Budget', base: '', rarity: 'rare', mods: ['+70 to maximum Life', '+35% to Cold Resistance'] }, true);
const pFlask = prio.itemPriority({ slot: 'flask1', name: 'Item mágico', base: '', rarity: 'magic', mods: [] }, true);
same([pUniq.tier, pUniq.reasonKey], [1, 'follow.items.prio.unique'], 'prioridade: arma única é P1');
same([pHelm.tier, pHelm.reasonKey, pHelm.reasonParam], [1, 'follow.items.prio.skills', '+2'], 'prioridade: capacete +2 Skills é P1');
same([pBody.tier, pBody.reasonKey], [1, 'follow.items.prio.spirit'], 'prioridade: peitoral com Espírito é P1');
same([pRing.tier, pRing.reasonKey], [2, 'follow.items.prio.lifeRes'], 'prioridade: anel com vida+res é P2');
same([pFlask.tier, pFlask.reasonKey], [3, 'follow.items.prio.utility'], 'prioridade: frasco mágico é P3');
ok(pUniq.score > pHelm.score && pHelm.score > pBody.score && pBody.score > pRing.score && pRing.score > pFlask.score, 'prioridade: ordem decrescente P1 -> P3');
ok(prio.itemPriority({ slot: 'ring1', name: 'Budget', base: '', rarity: 'rare', mods: ['+70 to maximum Life'] }, true).score > prio.itemPriority({ slot: 'ring1', name: 'Budget', base: '', rarity: 'rare', mods: ['+70 to maximum Life'] }, false).score, 'prioridade: item novo da etapa ganha bônus');

const parsedTrade = priceUtil.parseFollowTradeUrl('https://pathofexile2.com/br/trade/search/poe2/Fate%20of%20the%20Vaal?q=%7B%22query%22%3A%7B%22stats%22%3A%5B%7B%22type%22%3A%22count%22%2C%22value%22%3A%7B%22min%22%3A3%7D%2C%22filters%22%3A%5B%7B%22id%22%3A%22a%22%7D%2C%7B%22id%22%3A%22b%22%7D%2C%7B%22id%22%3A%22c%22%7D%2C%7B%22id%22%3A%22d%22%7D%5D%7D%5D%7D%2C%22sort%22%3A%7B%22price%22%3A%22asc%22%7D%7D');
same([parsedTrade?.region, parsedTrade?.league], ['/br', 'Fate of the Vaal'], 'preço: parse da URL Trade2');
const relaxed1 = priceUtil.relaxFollowTradeQuery(parsedTrade.query);
same(relaxed1?.query?.stats?.[0]?.value?.min, 2, 'preço: relaxa count.min de 3 para 2');
const relaxed2 = priceUtil.relaxFollowTradeQuery({ query: { stats: [{ type: 'and', filters: [{ id: 'a' }, { id: 'b' }] }] } });
same([relaxed2?.query?.stats?.[0]?.type, relaxed2?.query?.stats?.[0]?.value?.min], ['count', 1], 'preço: relaxa and com 2 filtros para count min 1');
same(priceUtil.relaxFollowTradeQuery({ query: { stats: [{ type: 'count', value: { min: 1 }, filters: [{ id: 'a' }] }] } }), null, 'preço: não relaxa count min 1');
same(priceUtil.rebuildFollowTradeUrl('/br', 'Fate of the Vaal', relaxed1).startsWith('https://pathofexile2.com/br/trade/search/poe2/Fate%20of%20the%20Vaal?q='), true, 'preço: reconstrói URL oficial');
same(priceUtil.buildFollowSearchIdUrl('/br', 'Conquerors of Wraeclast', 'abc123XYZ'), 'https://pathofexile2.com/br/trade/search/poe2/Conquerors%20of%20Wraeclast/abc123XYZ', 'preço: URL searchId em português');
same(priceUtil.buildFollowSearchIdUrl('', 'Standard', 'xyz789'), 'https://pathofexile2.com/trade/search/poe2/Standard/xyz789', 'preço: URL searchId em inglês');
const sampleBody = { query: { status: { option: 'securable' }, name: 'Headhunter' }, sort: { price: 'asc' } };
const gzToken = await priceUtil.encodeFollowSearchId(sampleBody);
ok(gzToken.startsWith('H4sIAAAAAAAAA'), 'preço: token gzip local começa com H4sIAAAAAAAAA (OS byte 0x03)');
ok(/^[A-Za-z0-9_-]+$/.test(gzToken), 'preço: token gzip local é base64url sem padding');
const gzBuf = Buffer.from(gzToken, 'base64url');
same(gzBuf.subarray(0, 10).toString('hex'), '1f8b0800000000000003', 'preço: cabeçalho gzip igual ao servidor GGG');
const unzipped = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'));
same(unzipped, sampleBody.query, 'preço: gunzip do token local devolve exatamente query interna');
const { tradeSiteUrl } = await import('../renderer/src/web/background/trade-site.ts');
same(
  tradeSiteUrl('https://pathofexile2.com/trade/search/poe2/Standard/abc', 'pt'),
  'https://pathofexile2.com/trade/search/poe2/Standard/abc',
  'tradeSiteUrl: não injeta /br/ em links de trade',
);
same(
  tradeSiteUrl('https://pathofexile2.com/br/trade/search/poe2/Standard/abc', 'pt'),
  'https://pathofexile2.com/trade/search/poe2/Standard/abc',
  'tradeSiteUrl: remove /br/ de links legados',
);
same([priceUtil.formatMinPrice(1, 'exalted'), priceUtil.formatMinPrice(1.5, 'divine'), priceUtil.formatMinPrice(10, 'chaos')], ['1 ex', '1.5 div', '10 c'], 'preço: formatação curta');
same(priceUtil.extractMinPrice([{ listing: { price: { amount: 2, currency: 'exalted' } } }])?.label, '2 ex', 'preço: extrai de array');
same(priceUtil.extractMinPrice({ result: [{ listing: { price: { amount: 15, currency: 'chaos' } } }] })?.label, '15 c', 'preço: extrai de {result}');
same(priceUtil.extractMinPrice([]), null, 'preço: lista vazia retorna null');

console.log(errors ? `${errors} erro(s) em ${checked} conferências` : `seguir build: ${checked} conferências OK`);
process.exit(errors ? 1 : 0);
