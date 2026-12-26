// Real PoB2 engine (skipped without it): trying an item leaves the build as it was, and a listing is measured like the same item copied.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pobPath = path.join(process.env.APPDATA || '', 'Path of Building Community (PoE2)');
if (!fs.existsSync(path.join(pobPath, 'Launch.lua'))) {
  console.log('motor do PoB2: PULADO (PoB2 não instalado)');
  process.exit(77);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-engine-'));
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => dir }, dialog: {}, ipcMain: { handle() {}, on() {} } };
  return load.call(this, request, ...rest);
};
const { PobWorker } = createRequire(import.meta.url)('../main/src/pob/pob-worker.cjs');

const buildPath = path.join(dir, 'build.xml');
const xml = fs.readFileSync(path.join(root, 'scripts/fixtures/follow/pob-zahduk.xml'), 'utf8');
fs.writeFileSync(buildPath, xml.replace('characterLevelAutoMode="false"', 'characterLevelAutoMode="true"'));
const build = { pobPath, buildPath, context: 'MAP', itemSet: '', treeSet: '', loadout: '' };

const text = (cls, base, ...mods) => `Item Class: ${cls}\nRarity: Rare\nTest Thing\n${base}\n--------\nItem Level: 82\n--------\n${mods.join('\n')}`;
const FEWER_CHARMS = text('Belts', 'Rawhide Belt', 'Has 1 Charm Slot', '+48 to maximum Life');
const AMULET = text('Amulets', 'Bloodstone Amulet', '+30 to maximum Life');
const STAFF = text('Staves', 'Ashen Staff', '+30 to maximum Mana');
const SCEPTRE = ['Omen Sceptre', 'Grants Skill: Level 18 Malice', '+20 to maximum Mana'];
// The game copies the roll before quality (120 in the item box) and tells the increase apart, after a long dash.
const withQuality = (roll) => text('Amulets', 'Bloodstone Amulet', '{ Prefix Modifier "Fecund" (Tier: 1) — Life — 20% Increased }', roll).replace('--------', '--------\nQuality (Life Modifiers): +20% (augmented)\n--------');
const QUALITY_COPIED = withQuality('+100(90-110) to maximum Life');
const QUALITY_FINAL = text('Amulets', 'Bloodstone Amulet', '+120 to maximum Life');
const listing = {
  id: 'x',
  listing: { price: { amount: 1, currency: 'divine' } },
  item: {
    rarity: 'Rare', name: 'Test Thing', typeLine: SCEPTRE[0], baseType: SCEPTRE[0], ilvl: 82, properties: [], sockets: [],
    grantedSkills: [{ name: 'Grants Skill', values: [['Level 18 Malice', 25]] }],
    explicitMods: [{ description: SCEPTRE[2], domain: 'explicit' }],
  },
};

const worker = new PobWorker(dir, () => {});
const must = (reply) => {
  assert.ok(reply.ok, JSON.stringify(reply).slice(0, 300));
  return reply.data;
};
const percent = (slot, key) => slot.presentation.rows.find((r) => r.key === key)?.percent_delta ?? 0;

let failed = false;
try {
  const before = must(await worker.loadBuild(build)).build.metrics;
  must(await worker.evaluateItem({ ...build, itemRaw: FEWER_CHARMS }));
  must(await worker.evaluateItem({ ...build, itemRaw: AMULET }));
  assert.deepEqual(must(await worker.loadBuild(build)).build.metrics, before);

  // The equipped amulet gives a jewel socket: the second amulet tried must lose it just like the first one.
  const amuletRows = async (on, itemRaw) => must(await worker.evaluateItem({ ...on, itemRaw })).slots[0].presentation.rows;
  const granted = (name) => {
    const file = path.join(dir, `${name}.xml`);
    const withSocket = fs.readFileSync(buildPath, 'utf8').replace('Allocates Paragon', "Allocates Zarokh's Gift").replaceAll('nodeId="7960"', 'nodeId="11184"');
    // That socket only takes jewels that are not unique.
    fs.writeFileSync(file, withSocket.replace(/Rarity: UNIQUE(\s+Heart of the Well)/, 'Rarity: RARE$1'));
    return { ...build, buildPath: file };
  };
  const second = AMULET.replace('+30 to', '+31 to');
  const direct = await amuletRows(granted('granted-direct'), second);
  const inSequence = granted('granted-sequence');
  await amuletRows(inSequence, AMULET);
  assert.deepEqual(await amuletRows(inSequence, second), direct, 'o segundo amuleto testado perde a passiva do amuleto equipado');

  // A campaign character meets enemies of its own level and the resistance penalty of its act, unless PoB says otherwise.
  const levelPath = path.join(dir, 'level.xml');
  const atLevel = async (level, penalty = '') => {
    const own = xml.replace(/<Input[^>]*name="resistancePenalty"[^>]*\/>/g, '').replace(/(<Build [^>]*?\blevel=")\d+/, `$1${level}`);
    fs.writeFileSync(levelPath, penalty ? own.replace(/(<Config[^>]*>\s*(?:<ConfigSet[^>]*>)?)/, `$1<Input name="resistancePenalty" number="${penalty}"/>`) : own);
    return must(await worker.loadBuild({ ...build, buildPath: levelPath })).build.metrics;
  };
  const endgame = await atLevel(90);
  const resist = async (level, penalty) => (await atLevel(level, penalty)).FireResistTotal - endgame.FireResistTotal;
  assert.deepEqual([await resist(10), await resist(32), await resist(33), await resist(45), await resist(60), await resist(61), await resist(65)], [60, 50, 40, 40, 20, 10, 0], 'penalidade de cada ato');
  assert.equal(await resist(20, -30), 30, 'a penalidade escolhida no PoB2 vale mais');
  assert.ok((await atLevel(20)).CombinedDPS > 0);

  const belt = must(await worker.traderGenerateQuery({ ...build, slotName: 'Belt', statWeights: [{ stat: 'FullDPS', weight: 1 }, { stat: 'TotalEHP', weight: 1 }] }));
  assert.ok(belt.mod_weights.length > 3 && !belt.mod_weights.some((m) => /^Legacy of/.test(m.text)), 'cinto não procura mods do Mageblood');

  const warned = AMULET.replace('Test Thing', 'You cannot use this item. Its stats will be ignored\n--------\nTest Thing');
  assert.equal(must(await worker.evaluateItem({ ...build, itemRaw: warned })).slots[0].presentation.item_name, 'Test Thing, Bloodstone Amulet', 'o aviso do jogo não vira o nome');

  const life = async (itemRaw) => percent(must(await worker.evaluateItem({ ...build, itemRaw })).slots[0], 'ehp');
  assert.equal(await life(QUALITY_COPIED), await life(QUALITY_FINAL), 'mod aumentado pela qualidade vale o número do jogo');

  // The third ring only counts for a character that has the slot, from Unfurled Finger in the Ritualist tree.
  const ring3 = path.join(dir, 'ring3.xml');
  fs.writeFileSync(ring3, fs.readFileSync(buildPath, 'utf8').replace(/<Spec ascendClassId="1" ascendancyInternalId="Sorceress1" classId="7" classInternalId="7"([^>]*nodes=")/, '<Spec ascendClassId="3" ascendancyInternalId="Huntress3" classId="8" classInternalId="8"$136365,17058,34785,').replace('<Slot itemId="0" itemPbURL="" name="Ring 3"/>', '<Slot itemId="8" itemPbURL="" name="Ring 3"/>'));
  const ringSlots = async (on) => must(await worker.evaluateItem({ ...on, itemRaw: text('Rings', 'Sapphire Ring', '+30 to maximum Life') })).slots.map((s) => [s.pob_slot, s.presentation.verdict !== 'NOT_EVALUATED']);
  assert.deepEqual(await ringSlots(build), [['Ring 1', true], ['Ring 2', true]]);
  assert.deepEqual(await ringSlots({ ...build, buildPath: ring3 }), [['Ring 1', true], ['Ring 2', true], ['Ring 3', true]]);
  const third = must(await worker.evaluateItem({ ...build, buildPath: ring3, itemRaw: text('Rings', 'Sapphire Ring', '+300 to maximum Life') })).slots.find((x) => x.pob_slot === 'Ring 3');
  assert.equal(third.presentation.rows.find((r) => r.key === 'life').absolute_delta, 300, 'o terceiro anel conta');
  must(await worker.loadBuild(build));

  // The build holds a wand and a sceptre: the game allows one sceptre, so it only replaces the other one.
  const sceptreSlots = must(await worker.evaluateItem({ ...build, itemRaw: text('Sceptres', ...SCEPTRE) })).slots;
  assert.deepEqual(sceptreSlots.map((s) => s.pob_slot), ['Weapon 2'], 'cetro só no lugar do cetro');
  const [copied] = sceptreSlots;
  const sold = must(await worker.traderEvaluateResults({ ...build, slotName: 'Weapon 2', listings: [listing], league: 'Standard' })).items[0];
  assert.ok(sold.card.implicit_mods.some((m) => m.text === SCEPTRE[1]), 'a habilidade do anúncio entra no item');
  assert.ok(Math.abs(sold.ehp_pct - percent(copied, 'ehp')) < 0.1, `cetro: anúncio ${sold.ehp_pct}, copiado ${percent(copied, 'ehp')}`);
  // This build has no quest rewards in PoB, so its Spirit is short by what the campaign gives.
  const spiritOf = (slot) => slot.presentation.warnings.find((w) => w.code.startsWith('SPIRIT_SHORTAGE'));
  const maybe = spiritOf(copied);
  assert.equal(maybe?.code, 'SPIRIT_SHORTAGE_UNVERIFIED');
  assert.deepEqual(sold.spirit_short, { missing: maybe.values.cand, unverified: true });
  // Quest nodes only exist on the 1.0 tree; this build's own tree is older.
  const onNewTree = (name, quests) => {
    const file = path.join(dir, `${name}.xml`);
    const xml = fs.readFileSync(buildPath, 'utf8').replaceAll('treeVersion="0_5"', 'treeVersion="1_0"');
    fs.writeFileSync(file, xml.replace(/(<Spec [^>]*\bnodes=")/, `$1${quests}`));
    return { ...build, buildPath: file };
  };
  const freeSpirit = async (on) => must(await worker.loadBuild(on)).build.metrics;
  const none = await freeSpirit(onNewTree('quests-none', ''));
  const all = await freeSpirit(onNewTree('quests-all', '7753,14354,46213,55625,'));
  assert.equal(none.QuestSpiritMissing, all.SpiritUnreserved - none.SpiritUnreserved, 'o que falta é o que as missões dão');
  assert.equal(all.QuestSpiritMissing, 0);

  // A listing the character cannot wear says so, with the same warnings as the comparison.
  const plate = { ...listing, item: { ...listing.item, typeLine: 'Soldier Cuirass', baseType: 'Soldier Cuirass', grantedSkills: [], explicitMods: [] } };
  const heavy = must(await worker.traderEvaluateResults({ ...build, slotName: 'Body Armour', listings: [plate], league: 'Standard' })).items[0];
  const worn = (slot) => slot.presentation.warnings.filter((w) => /REQUIREMENT/.test(w.code));
  const [heavyCopied] = must(await worker.evaluateItem({ ...build, itemRaw: heavy.item_raw })).slots;
  assert.equal(heavy.wear_warnings[0]?.metric, 'strength');
  assert.deepEqual(heavy.wear_warnings, worn(heavyCopied), 'o anúncio avisa o mesmo que a comparação');
  assert.deepEqual(sold.wear_warnings, worn(copied));

  // With quest rewards on the tree the number is certain, and the item is at most a sidegrade.
  const oneQuest = onNewTree('quests-one', '7753,');
  const [sure] = must(await worker.evaluateItem({ ...oneQuest, itemRaw: text('Sceptres', ...SCEPTRE) })).slots;
  const soldSure = must(await worker.traderEvaluateResults({ ...oneQuest, slotName: 'Weapon 2', listings: [listing], league: 'Standard' })).items[0];
  assert.equal(spiritOf(sure)?.code, 'SPIRIT_SHORTAGE');
  assert.deepEqual(soldSure.spirit_short, { missing: spiritOf(sure).values.cand, unverified: false });
  must(await worker.loadBuild(build));

  // Upgrader listing x the same text copied. A staff pushes the sceptre out; the main skill goes with the item that granted it.
  const variant = (name, main, skill, id, from, fullDps = 'nil') => {
    const file = path.join(dir, `${name}.xml`);
    const group = new RegExp(`includeInFullDPS="nil"([^>]*slot="${main === 13 ? 'Weapon 1' : 'Weapon 2'}"[^>]*>\\s*<Gem [^>]*)gemId="[^"]*"([^>]*)nameSpec="${from}"([^>]*)skillId="[^"]*" variantId="[^"]*"`);
    const xml = fs.readFileSync(buildPath, 'utf8').replace('mainSocketGroup="8"', `mainSocketGroup="${main}"`)
      .replace(new RegExp(`(Grants Skill: Level \\d+) ${from}`), `$1 ${skill}`)
      .replace(group, `includeInFullDPS="${fullDps}"$1$2nameSpec="${skill}"$3skillId="${id}"`);
    assert.ok(xml.includes(`skillId="${id}"`), name);
    fs.writeFileSync(file, xml);
    return { ...build, buildPath: file };
  };
  const staff = { ...listing, item: { ...listing.item, typeLine: 'Ashen Staff', baseType: 'Ashen Staff', grantedSkills: [] } };
  const cases = [
    ['mão esquerda sai', build, false],
    ['habilidade principal da varinha', variant('wand', 13, 'Bone Blast', 'BoneBlastPlayer', 'Power Siphon'), true],
    ['habilidade da varinha no Full DPS', variant('wand-full', 13, 'Bone Blast', 'BoneBlastPlayer', 'Power Siphon', 'true'), true],
    ['habilidade principal do cetro', variant('sceptre', 15, 'Bone Blast', 'BoneBlastPlayer', 'Purity of Lightning'), true],
  ];
  for (const [name, on, lost] of cases) {
    const ad = must(await worker.traderEvaluateResults({ ...on, slotName: 'Weapon 1', listings: [staff], league: 'Standard' })).items[0];
    const same = must(await worker.evaluateItem({ ...on, itemRaw: ad.item_raw })).slots.find((s) => s.pob_slot === 'Weapon 1');
    if (lost) assert.equal(Math.round(percent(same, 'primary_offense')), -100, `${name}: a habilidade sai com o item`);
    assert.ok(Math.abs(ad.ehp_pct - percent(same, 'ehp')) < 0.1, `${name}: vida ${ad.ehp_pct} x ${percent(same, 'ehp')}`);
    assert.ok(Math.abs(ad.dps_pct - percent(same, 'primary_offense')) < 0.1, `${name}: dano ${ad.dps_pct} x ${percent(same, 'primary_offense')}`);
  }
  // The damage on the sheet is the one the comparison starts from, minions included.
  const minions = path.join(dir, 'minions.xml');
  fs.writeFileSync(minions, fs.readFileSync(buildPath, 'utf8').replace(/includeInFullDPS="nil"( label="") mainActiveSkill="2" mainActiveSkillCalcs="2"(>\s*<Gem [^>]*)count="1"([^>]*)gemId="[^"]*SkillGemSpellTotem"([^>]*)nameSpec="Spell Totem"([^>]*)skillId="[^"]*" variantId="[^"]*"/, 'includeInFullDPS="true"$1 mainActiveSkill="1" mainActiveSkillCalcs="1"$2count="5"$3$4nameSpec="Skeletal Warrior"$5skillId="SummonSkeletalWarriorsPlayer"'));
  const army = { ...build, buildPath: minions };
  assert.equal(must(await worker.loadBuild(army)).build.build.main_skill_identity.damage_owner, 'MINION');
  const armyAd = must(await worker.traderEvaluateResults({ ...army, slotName: 'Amulet', listings: [{ ...listing, item: { ...listing.item, typeLine: 'Bloodstone Amulet', baseType: 'Bloodstone Amulet', grantedSkills: [] } }], league: 'Standard' })).items[0];
  assert.ok(armyAd.base_dps > 0 && armyAd.base_ehp > 0, 'o anúncio diz o número de antes');
  for (const on of [build, army]) {
    const sheet = must(await worker.loadBuild(on)).build.normalized.offense.primary_dps;
    assert.ok(sheet > 0);
    assert.equal(sheet, (await amuletRows(on, AMULET)).find((r) => r.key === 'primary_offense').cur, 'dano da ficha e da comparação');
  }
  // The granted level of the equipped sceptre goes back after a listing with another level.
  const ring = { ...listing, item: { ...listing.item, typeLine: 'Sapphire Ring', baseType: 'Sapphire Ring', grantedSkills: [] } };
  const lowLevel = { ...listing, item: { ...listing.item, grantedSkills: [{ name: 'Grants Skill', values: [['Level 5 Purity of Lightning', 25]] }] } };
  const sell = async (slotName, l) => must(await worker.traderEvaluateResults({ ...build, slotName, listings: [l], league: 'Standard' })).items[0];
  must(await worker.loadBuild(build));
  const alone = await sell('Ring 1', ring);
  await sell('Weapon 2', lowLevel);
  assert.equal((await sell('Ring 1', ring)).ehp_pct, alone.ehp_pct, 'o anúncio anterior não muda o seguinte');
  must(await worker.loadBuild(build));

  // Without login a wand is searched by its mods: it has no damage of its own to sort by.
  const query = must(await worker.traderGenerateQuery({ ...build, slotName: 'Weapon 1' }));
  assert.equal(query.category_query, 'weapon.wand');
  assert.equal(query.anonymous_post_body.query.stats[0].type, 'count');

  // A main skill without damage: the player picks another one, and every number comes from it.
  const mute = path.join(dir, 'mute.xml');
  const muteXml = fs.readFileSync(buildPath, 'utf8').replace('mainSocketGroup="8"', 'mainSocketGroup="11"');
  fs.writeFileSync(mute, muteXml);
  const noSkill = { ...build, buildPath: mute, skill: '' };
  const sheetOf = async (on) => {
    const { build: b } = must(await worker.loadBuild(on));
    return { dps: b.normalized.offense.primary_dps, skill: b.chosen_skill, name: b.build.main_skill_identity.skill_name };
  };
  const own = await sheetOf(noSkill);
  assert.deepEqual([own.dps, own.skill, own.name], [0, '', 'Archmage']);
  const started = Date.now();
  const skills = must(await worker.damageSkills(noSkill));
  console.log(`habilidades com dano em ${Date.now() - started} ms:`, skills.map((s) => `${s.name} ${Math.round(s.dps)}`).join(', '));
  assert.ok(skills.length >= 3 && skills.every((s) => s.id && s.name && s.dps >= 0.5), 'só habilidades com dano');
  assert.deepEqual(skills.map((s) => s.dps), skills.map((s) => s.dps).sort((a, b) => b - a), 'a melhor primeiro');
  assert.equal(new Set(skills.map((s) => s.id)).size, skills.length);
  assert.ok(!skills.some((s) => s.name === 'Archmage'));
  assert.deepEqual(await sheetOf(noSkill), own, 'montar a lista não muda a build');
  for (const s of skills) {
    const got = await sheetOf({ ...noSkill, skill: s.id });
    assert.deepEqual([got.skill, got.name], [s.id, s.name]);
    assert.ok(Math.abs(got.dps - s.dps) <= s.dps * 1e-6, `${s.name}: ficha ${got.dps}, lista ${s.dps}`);
  }
  assert.deepEqual(must(await worker.damageSkills({ ...noSkill, skill: skills[1].id })), skills);

  // The same item under each skill, one right after the other: the comparison and the listing follow the choice.
  const best = skills.find((s) => s.name === 'Firestorm') ?? skills[0];
  const other = skills.find((s) => s.name !== best.name);
  const wandItem = text('Amulets', 'Bloodstone Amulet', '+3 to Level of all Spell Skills', '+30 to maximum Life');
  const offense = async (on) => (await amuletRows(on, wandItem)).find((r) => r.key === 'primary_offense');
  const amuletAd = { ...listing, item: { ...listing.item, typeLine: 'Bloodstone Amulet', baseType: 'Bloodstone Amulet', grantedSkills: [], explicitMods: [{ description: '+3 to Level of all Spell Skills', domain: 'explicit' }, { description: '+30 to maximum Life', domain: 'explicit' }] } };
  const adOf = async (on) => must(await worker.traderEvaluateResults({ ...on, slotName: 'Amulet', listings: [amuletAd], league: 'Standard' })).items[0];
  assert.equal(await offense(noSkill), undefined);
  assert.equal((await adOf(noSkill)).base_dps, 0);
  for (const s of [best, other, best]) {
    const on = { ...noSkill, skill: s.id };
    const row = await offense(on);
    assert.ok(Math.abs(row.cur - s.dps) <= s.dps * 1e-6, `${s.name}: comparação ${row.cur}, lista ${s.dps}`);
    const ad = await adOf(on);
    assert.ok(Math.abs(ad.base_dps - s.dps) <= s.dps * 0.001, `${s.name}: anúncio ${ad.base_dps}, lista ${s.dps}`);
    assert.ok(Math.abs(ad.dps_pct - row.percent_delta) < 0.1, `${s.name}: anúncio ${ad.dps_pct}%, comparação ${row.percent_delta}%`);
  }
  assert.ok(must(await worker.traderGenerateQuery({ ...noSkill, skill: best.id, slotName: 'Amulet' })).mod_weights.length > 3);
  assert.equal(await offense(noSkill), undefined, 'sem a escolha volta a habilidade da build');
  assert.deepEqual(await sheetOf(noSkill), own);
  // Also through the presets, and without naming it the choice stays.
  assert.equal(must(await worker.setPreset({ skill: best.id })).build.chosen_skill, best.id);
  assert.equal(must(await worker.setPreset({ context: 'BOSS' })).build.chosen_skill, best.id);
  assert.equal(must(await worker.setPreset({ context: 'MAP', skill: '' })).build.chosen_skill, '');

  // Another item set, without the wand and the skill it grants: the choice follows, and clearing it still finds the build's own skill.
  const twoSets = path.join(dir, 'mute-sets.xml');
  const set1 = /<ItemSet [\s\S]*?<\/ItemSet>/.exec(muteXml)[0];
  const set2 = set1.replace(/(<ItemSet [^>]*\bid=")[^"]*/, '$12').replace(/(<Slot [^>]*itemId=")\d+("[^>]*name="Weapon 1")/, '$10$2');
  assert.notEqual(set2.replace(/id="2"/, 'id="1"'), set1);
  fs.writeFileSync(twoSets, muteXml.replace(set1, () => set1 + set2));
  const inSet = (itemSet, skill) => ({ ...noSkill, buildPath: twoSets, itemSet, skill });
  const other2 = path.join(dir, 'other.xml');
  fs.copyFileSync(buildPath, other2);
  const fresh = async (on) => {
    must(await worker.loadBuild({ ...build, buildPath: other2 }));
    return sheetOf(on);
  };
  const bare = await fresh(inSet('2', best.id));
  assert.ok(bare.skill === best.id && bare.dps > 0 && bare.dps < best.dps, 'sem a varinha a mesma habilidade dá menos dano');
  assert.ok(Math.abs((await fresh(inSet('1', best.id))).dps - best.dps) <= best.dps * 1e-6);
  for (const on of [inSet('2', best.id), inSet('2', ''), inSet('1', best.id), inSet('2', best.id), inSet('', '')]) {
    const got = await sheetOf(on);
    assert.deepEqual(got, on.skill ? { ...bare, dps: on.itemSet === '2' ? bare.dps : got.dps } : own);
    if (on.itemSet === '1') assert.ok(Math.abs(got.dps - best.dps) <= best.dps * 1e-6);
  }
  const wandSkill = skills.find((s) => s.name === 'Power Siphon');
  const bareSkills = must(await worker.damageSkills(inSet('2', '')));
  assert.ok(bareSkills.every((s) => s.dps >= 0.5) && !bareSkills.some((s) => s.id === wandSkill.id && s.dps === wandSkill.dps), 'a lista é de cada conjunto');

  // A loadout with another item set: loading it again keeps the chosen skill, also one that comes with the wand.
  const twin = path.join(dir, 'mute-twin.xml');
  // The loadout's own set has no wand, so applying it takes the group of the wand's skill away and creates it again.
  fs.writeFileSync(twin, muteXml.replace('<Spec ', '<Spec title="One {1}" ')
    .replace(set1, () => set2.replace('id="2"', 'id="1"').replace('title="Default"', 'title="One {1}"') + set1.replace('id="1"', 'id="2"')));
  const fromWand = { ...noSkill, buildPath: twin, loadout: 'One {1}', itemSet: '2', skill: 'PowerSiphonPlayer|item|Weapon 1|Power Siphon' };
  const firstLoad = await sheetOf(fromWand);
  assert.deepEqual([firstLoad.skill, firstLoad.name], [fromWand.skill, 'Power Siphon']);
  assert.ok(firstLoad.dps > 0);
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(await sheetOf(fromWand), firstLoad, `carga ${i + 2} com a habilidade da varinha`);
    assert.ok(Math.abs((await offense(fromWand)).cur - firstLoad.dps) <= firstLoad.dps * 1e-6);
  }

  // Loadouts with their own config set: Map and Boss count in each one, with and without a choice.
  const configs = path.join(dir, 'two-configs.xml');
  const configSet = /<ConfigSet [\s\S]*?<\/ConfigSet>/.exec(muteXml)[0];
  const spec = /<Spec [\s\S]*?<\/Spec>/.exec(muteXml)[0];
  const titled = (xml, id, title) => xml.replace(/^<\w+ [^>]*>/, (tag) => tag.replace(/ title="[^"]*"/, '').replace(/ id="[^"]*"/, id ? ` id="${id}"` : '$&').replace(/^<\w+/, `$& title="${title}"`));
  const twoConfigs = muteXml
    .replace(set1, () => titled(set1, '1', 'Map') + titled(set1, '2', 'Boss'))
    .replace(spec, () => titled(spec, '', 'Map') + titled(spec, '', 'Boss'))
    .replace(configSet, () => titled(configSet, '1', 'Map') + titled(configSet, '2', 'Boss'));
  for (const [main, skill] of [[11, best.id], [8, '']]) {
    fs.writeFileSync(configs, twoConfigs.replace('mainSocketGroup="11"', `mainSocketGroup="${main}"`));
    const at = async (context, loadout, itemSet = '') => (await sheetOf({ ...noSkill, buildPath: configs, context, loadout, itemSet, skill })).dps;
    const map = await at('MAP', 'Map');
    const boss = await at('BOSS', 'Map');
    assert.ok(map > boss * 1.05, `mapa ${map}, chefe ${boss}`);
    for (const [context, itemSet] of [['MAP', ''], ['BOSS', ''], ['MAP', ''], ['BOSS', '1'], ['BOSS', '2'], ['MAP', '2']]) {
      const want = context === 'MAP' ? map : boss;
      const got = await at(context, 'Boss', itemSet);
      assert.ok(Math.abs(got - want) <= want * 1e-6, `${context} no loadout Boss, conjunto ${itemSet || 'dele'}: ${got}, esperado ${want}`);
    }
  }

  // The build's own skill, when it comes with the wand, is found again after a set without the wand.
  const wandMain = path.join(dir, 'wand-main.xml');
  fs.writeFileSync(wandMain, fs.readFileSync(twoSets, 'utf8').replace('mainSocketGroup="11"', 'mainSocketGroup="13"'));
  const ownInSet = (itemSet) => sheetOf({ ...noSkill, buildPath: wandMain, itemSet });
  const ownWand = await ownInSet('1');
  assert.deepEqual([ownWand.name, ownWand.dps > 0], ['Power Siphon', true]);
  assert.notEqual((await ownInSet('2')).name, 'Power Siphon');
  assert.deepEqual(await ownInSet('1'), ownWand);

  // The choice only counts while the build's own skill deals no damage, and it comes back when that happens again.
  const fixed = path.join(dir, 'fixed.xml');
  const chosenHere = { ...build, buildPath: fixed, skill: best.id };
  for (const main of [11, 8, 11]) {
    fs.writeFileSync(fixed, muteXml.replace('mainSocketGroup="11"', `mainSocketGroup="${main}"`));
    const got = await sheetOf(chosenHere);
    assert.deepEqual([got.skill, got.name === 'Firestorm'], main === 11 ? [best.id, true] : ['', false]);
    assert.ok(got.dps > 0);
    assert.ok(Math.abs((await offense(chosenHere)).cur - got.dps) <= got.dps * 1e-6);
    assert.ok(Math.abs((await adOf(chosenHere)).base_dps - got.dps) <= got.dps * 0.001);
  }

  // A minion that deals no damage and one skill marked for Full DPS: that skill is the damage of the build.
  const cleric = path.join(dir, 'cleric.xml');
  let fire = 0;
  fs.writeFileSync(cleric, fs.readFileSync(buildPath, 'utf8')
    .replace(/mainActiveSkill="2" mainActiveSkillCalcs="2"(>\s*<Gem [^>]*)gemId="[^"]*SkillGemSpellTotem"([^>]*)nameSpec="Spell Totem"([^>]*)skillId="[^"]*" variantId="[^"]*"/, 'mainActiveSkill="1" mainActiveSkillCalcs="1"$1$2nameSpec="Skeletal Cleric"$3skillId="SummonSkeletalClericsPlayer"')
    .replace(/includeInFullDPS="nil"/g, (m) => (++fire === 10 ? 'includeInFullDPS="true"' : m)));
  const healer = { ...build, buildPath: cleric, skill: best.id };
  const healerInfo = must(await worker.loadBuild(healer)).build;
  assert.deepEqual([healerInfo.build.main_skill_identity.damage_owner, healerInfo.build.full_dps_skills.length], ['MINION', 1]);
  assert.ok(healerInfo.metrics['Minion.CombinedDPS'] < 1 && healerInfo.normalized.offense.full_dps > 0);
  assert.deepEqual([healerInfo.normalized.offense.primary_dps, healerInfo.chosen_skill], [healerInfo.normalized.offense.full_dps, '']);
  const healerRow = await offense(healer);
  const healerAd = await adOf(healer);
  assert.ok(Math.abs(healerAd.base_dps - healerRow.cur) <= healerRow.cur * 0.001 && Math.abs(healerAd.dps_pct - healerRow.percent_delta) < 0.1);

  // An id the build no longer has is ignored; the same skill with another support is still the one chosen.
  assert.deepEqual(await sheetOf({ ...noSkill, skill: 'GonePlayer|gem||Gone' }), own);
  const pasted = path.join(dir, 'mute-pasted.xml');
  fs.writeFileSync(pasted, muteXml.replace(/(nameSpec="Firestorm"[\s\S]*?)<Gem [^>]*nameSpec="Unleash"[^>]*\/>/, '$1'));
  const renewed = await sheetOf({ ...noSkill, buildPath: pasted, skill: best.id });
  assert.equal(renewed.name, best.name);
  assert.ok(renewed.dps > 0 && renewed.skill && renewed.skill !== best.id);

  // Full DPS already says which skills count: the choice is not used.
  const full = path.join(dir, 'mute-full.xml');
  let nth = 0;
  fs.writeFileSync(full, muteXml.replace(/includeInFullDPS="nil"/g, (m) => (++nth === 10 ? 'includeInFullDPS="true"' : m)));
  const fullSheet = await sheetOf({ ...noSkill, buildPath: full, skill: other.id });
  assert.ok(fullSheet.dps > 0);
  assert.deepEqual([fullSheet.skill, fullSheet.name], ['', 'Archmage']);
  must(await worker.loadBuild(build));

  // An item under test in the Upgrader can push others out (charms, off hand): they are back afterwards.
  for (const [slotName, baselineItemRaw] of [['Belt', FEWER_CHARMS], ['Weapon 1', STAFF]]) {
    must(await worker.traderEvaluateResults({ ...build, slotName, baselineItemRaw, listings: [listing], league: 'Standard' }));
    assert.deepEqual(must(await worker.loadBuild(build)).build.metrics, before, `${slotName}: a build não voltou igual`);
  }
  console.log('motor do PoB2: OK', `cetro ${sold.ehp_pct.toFixed(1)}% de vida efetiva nos dois caminhos`);
} catch (err) {
  failed = true;
  console.error('ERRO: motor do PoB2\n', err.message);
} finally {
  await worker.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
