// Tier names in words. The filter's own names (`group1t1`, `evhider`) say nothing to the player.
import type { LootfilterTier } from '../background/bridge';

export interface Words {
  key: string;
  params?: Record<string, string | number>;
}

type NamedTier = Pick<LootfilterTier, 'type' | 'tier' | 'thresholds' | 'visibility'>;

const CAMPAIGN_END = 64;
const ENDGAME_START = 65;

// `$type` prefix, `$tier` pattern, name (`{n}` is the captured number). The first match wins.
const NAMES: readonly [string, RegExp, string][] = [
  ['', /^exhide$/, 'rest'],
  ['', /^restex$/, 'unlisted'],
  ['currency->leveling', /^jewellers$/, 'jewellers'],
  ['currency->leveling', /^rare$/, 'usefulCurrency'],
  ['currency->leveling', /^magic$/, 'magicOrbs'],
  ['currency->leveling', /^wisdom/, 'wisdom'],
  ['currency', /^supplymagic$/, 'supplyMagic'],
  ['currency', /^supplieslow$/, 'supplyLow'],
  ['gold', /^any$/, 'anyAmount'],
  ['verisium', /^any$/, 'anyAmount'],
  ['currency->splinter', /^t\d+$/, 'anyAmount'],
  ['sockets', /^socketleveling(\d)$/, 'runesLeveling'],
  ['sockets', /^supplylow$/, 'runesCommon'],
  ['legacytemp', /^any$/, 'legacyRunes'],
  ['gems->uncut', /spirit/, 'uncutSpirit'],
  ['gems->uncut', /support/, 'uncutSupport'],
  ['gems->uncut', /skill/, 'uncutSkill'],
  ['gems', /^upgradedgems/, 'twiceCorrupted'],
  ['gems', /^any$/, 'anyGem'],
  ['uniques', /^sekhemaring$/, 'ringSocket'],
  ['uniques', /^twicecorrupted/, 'twiceCorrupted'],
  ['uniques', /^vaalmod/, 'vaalMod'],
  ['uniques', /^vaaltype/, 'vaalUnique'],
  ['uniques', /^multispecialhigh$/, 'maybeTop'],
  ['uniques', /^multispecial$/, 'maybeGood'],
  ['uniques', /^overquality/, 'extraQuality'],
  ['uniques', /^oversocket/, 'extraSockets'],
  ['uniques', /^earlyleague$/, 'earlyLeague'],
  ['uniques', /^loreweave/, 'uniqueRings'],
  ['uniques', /^corrupted/, 'corruptedImplicit'],
  ['uniques', /^t3boss$/, 'bossT3'],
  ['uniques', /^hideable$/, 'cheap'],
  ['waystone->hiders', /^corrupted/, 'corrupted'],
  ['waystone->hiders', /^mirrored/, 'mirrored'],
  ['waystones', /overleveled$/, 'mapLow'],
  ['waystones', /^decomap\d$/, 'mapMark'],
  ['waystones', /^deco_wsup_t(\d+)$/, 'mapUpgrade'],
  ['waystones', /^deco_corruptedmod$/, 'enchantedMark'],
  ['waystones', /^corrupted8/, 'mapMods'],
  ['waystones', /^enchanted/, 'enchanted'],
  ['waystones', /^waystone_t(\d+)$/, 'mapTier'],
  ['waystones', /^waystone_rares_other$/, 'mapRares'],
  ['maplike->special', /^vaultkeysrare$/, 'reliquaryRare'],
  ['maplike->special', /^vaultkeys$/, 'reliquary'],
  ['maplike->special', /^superkeys$/, 'pinnacleKeys'],
  ['maplike->special', /^logbooks/, 'logbooks'],
  ['miscmapitemsextra', /^trialkeyultimatumreward$/, 'ultimatumReward'],
  ['miscmapitemsextra', /^trialkeyultimatum/, 'ultimatum'],
  ['miscmapitemsextra', /^trialkeysanctum/, 'barya'],
  ['miscmapitemsextra', /^trialspecial$/, 'baryaTest'],
  ['miscmapitemsextra', /^relickeys/, 'vaultKeys'],
  ['chancing', /^chances$/, 'chanceTop'],
  ['chancing', /^chancea$/, 'chanceGood'],
  ['chancing', /^chanceany$/, 'chanceAny'],
  ['*->salvagable', /martialany$/, 'weapons'],
  ['*->salvagable', /casterany$/, 'casterWeapons'],
  ['*->salvagable', /armorany$/, 'armours'],
  ['*->salvagable', /flask$/, 'flasksCharms'],
  ['*->salvagable', /^socketssmall1$/, 'small'],
  ['*->salvagable', /^socketssmall2$/, 'narrow'],
  ['*->salvagable', /^socketsothers$/, 'large'],
  ['*->conditionalhiders', /^hideweapons/, 'weaponsShields'],
  ['*->conditionalhiders', /^arhider$/, 'def.ar'],
  ['*->conditionalhiders', /^evhider$/, 'def.ev'],
  ['*->conditionalhiders', /^eshider$/, 'def.es'],
  ['*->conditionalhiders', /^arevhider$/, 'def.arev'],
  ['*->conditionalhiders', /^areshider$/, 'def.ares'],
  ['*->conditionalhiders', /^eveshider$/, 'def.eves'],
  ['conditionalhide', /^idhider$/, 'identifiedRares'],
  ['conditionalhide', /^corruptedrares$/, 'corruptedRares'],
  ['hidelayer', /^outdatedlevelflask/, 'oldFlasks'],
  ['hidelayer', /^normalmagic/, 'normalMagic'],
  ['hidelayer', /^rares/, 'rares'],
  ['hidelayer', /^final$/, 'everythingElse'],
  ['lowstrictnessshowlayer', /^normalmagic/, 'normalMagic'],
  ['lowstrictnessshowlayer', /^rares/, 'rares'],
  ['lowstrictnessshowlayer', /^anyfinal$/, 'everythingElse'],
  ['decorators->rareeg', /^basic/, 'allRares'],
  ['decorators->rareeg', /caster$/, 'casterWeapons'],
  ['decorators->rareeg', /^ilvl/, 'highIlvl'],
  ['decorators->rareeg', /implicit$/, 'corruptedImplicit'],
  ['decorators->rareeg', /^corrupted/, 'corrupted'],
  ['*->decorators', /^large/, 'large'],
  ['*->decorators', /^medium(rares)?1$/, 'narrow'],
  ['*->decorators', /^medium(rares)?2$/, 'medium'],
  ['*->decorators', /^tiny/, 'small'],
  ['*->decorators', /^noticeearly$/, 'firstAreas'],
  ['endgame->normalcraft->economy', /^group\dt(\d)$/, 'tier'],
  ['rr', /^t(\d)/, 'tier'],
  ['endgame->jewellery', /^jt(\d)/, 'tier'],
  ['endgame->normalcraft->any', /^t(\d)/, 'tier'],
  ['endgame->normalcraft->any', /^minionsceptres/, 'sceptres'],
  ['endgame->normalcraft->extra', /^wands$/, 'wands'],
  ['endgame->normalcraft->decorator', /^regular/, 'allBases'],
  ['endgame->normalcraft->decorator', /^normal\d+$/, 'highIlvl'],
  ['endgame->normalcraft->decorator', /^quality/, 'withQuality'],
  ['endgame->normalcraft->decorator', /jwlry$/, 'ringsAmulets'],
  ['endgame->normalcraft->decorator', /^magic.*remover$/, 'unmarkMagic'],
  ['endgame->normalcraft->decorator', /^normal.*remover$/, 'unmarkNormal'],
  ['exotic->exceptional', /^chancingoverqual$/, 'chanceQuality'],
  ['exotic->exceptional', /^chancingoversocket/, 'chanceSockets'],
  ['exotic->exceptional', /^overqual1q1$/, 'extraQualityTop'],
  ['exotic->exceptional', /^oversockt1/, 'extraSocketsTop'],
  ['exotic->exceptional', /^overqual/, 'extraQuality'],
  ['exotic->exceptional', /^oversock/, 'extraSockets'],
  ['exotic->state', /^twicecorruptedrare$/, 'twiceRare'],
  ['exotic->state', /^twicecorruptedmagic$/, 'twiceMagic'],
  ['exoticmods', /^cmboots$/, 'boots'],
  ['exoticmods', /^cmamulets$/, 'amulets'],
  ['exoticmods', /^cmcaster/, 'wandsStaves'],
  ['exoticmods', /^cmsceptres$/, 'sceptres'],
  ['exoticmods', /^cmranged$/, 'bowsCrossbows'],
  ['exoticmods', /^cmspears$/, 'spears'],
  ['exoticmods', /^cm2handed$/, 'twoHanded'],
  ['ut', /^anyremaining\dgear$/, 'otherGear'],
  ['ut', /^anyremaining\dj$/, 'otherJewellery'],
  ['ut', /^gear\d([a-c])$/, 'gearRank'],
  ['ut', /^j\d([a-c])$/, 'jewelleryRank'],
  ['jewels', /^anytimelost$/, 'timeLost'],
  ['jewels', /^anycorruptedmod$/, 'corruptedImplicit'],
  ['jewels', /^any5modded$/, 'corruptedMods'],
  ['jewels', /^anyrare$/, 'jewelsRare'],
  ['jewels', /magic$/, 'jewelsMagic'],
  ['endgame->flasks', /quality/, 'flasksQuality'],
  ['endgame->flasks', /^toplevel/, 'flasksTop'],
  ['endgame->flasks', /^earlymapping/, 'firstMaps'],
  ['endgame->charms', /^topquality/, 'topQuality'],
  ['endgame->charms', /^quality/, 'withQuality'],
  ['endgame->charms', /^hight1/, 'charmsTop'],
  ['endgame->charms', /^highother/, 'charmsOther'],
  ['endgame->charms', /^earlymapping/, 'firstMaps'],
  ['endgame->charms', /^any/, 'charmsAny'],
  ['leveling->progressivehide', /^normal/, 'weakNormal'],
  ['leveling->progressivehide', /^magic/, 'weakMagic'],
  ['leveling->firstlevelsmagic', /./, 'magicItems'],
  ['leveling->firstlevelsnormal', /./, 'normalItems'],
  ['leveling->flasks->life', /^t\d+$/, 'lifeFlask'],
  ['leveling->flasks->mana', /^t\d+$/, 'manaFlask'],
  ['leveling->charms', /^selected$/, 'charmsTop'],
  ['leveling->charms', /^any$/, 'charmsAny'],
  ['leveling->rare->armours', /^(ar|ev|es|arev|ares|eves)$/, 'def.*'],
  ['leveling->normalmagic->armours', /^(ar|ev|es|arev|ares|eves)$/, 'def.*'],
  ['leveling', /^jewellery$/, 'jewellery'],
  ['leveling', /^highertier/, 'highTier'],
  ['leveling', /^earlyboots$/, 'boots'],
  ['leveling->rare->remaining', /^anythingact(\d)$/, 'act'],
  ['leveling->rare->remaining', /^any$/, 'others'],
  ['leveling->magic->remaining', /^act(\d)$/, 'act'],
  ['leveling->magic->remaining', /^rest$/, 'others'],
  ['relics', /^relicminimal$/, 'relicsQuiet'],
  ['relics', /^any$/, 'relicsAny'],
  ['special->alwaysshow', /./, 'alwaysShow'],
  ['exoticbases', /^superexotic/, 'basesTop'],
  ['exoticbases', /^kalandra/, 'basesKalandra'],
  ['exoticbases', /^assassincoins$/, 'coins'],
  ['exoticbases', /^pseudocrafts1$/, 'basesCraftTop'],
  ['exoticbases', /^pseudocrafts/, 'basesCraft'],
  ['exoticbases', /^commonexotic/, 'basesCommon'],
  ['questlikeexception', /^questlike$/, 'keys'],
  ['questlikeexception', /^questitems$/, 'questItems'],
  ['artifact', /^fishingrod$/, 'fishingRods'],
];

// Campaign weapon tiers: `$tier` to the item class name the app already has in both languages.
const WEAPONS: ReadonlyMap<string, string> = new Map([
  ['wands', 'Wands'],
  ['foci', 'Foci'],
  ['sceptres', 'Sceptres'],
  ['staves', 'Staves'],
  ['bows', 'Bows'],
  ['quivers', 'Quivers'],
  ['crossbows', 'Crossbows'],
  ['quarterstaves', 'Quarterstaves'],
  ['spears', 'Spears'],
  ['bucklers', 'Bucklers'],
  ['talismans', 'Talismans'],
  ['traps', 'Traps'],
  ['daggers', 'Daggers'],
  ['onehandmaces', 'One_Hand_Maces'],
  ['onehandswords', 'One_Hand_Swords'],
  ['twohandmaces', 'Two_Hand_Maces'],
  ['twohandswords', 'Two_Hand_Swords'],
  ['shieldsar', 'Tower_Shields'],
  ['shieldsarev', 'Targes'],
  ['shieldsares', 'Crest_Shields'],
]);

// Said beside the name when two lists of the same screen use the same names.
const NOTES: readonly [string, string][] = [
  ['rare->salvagable', 'rare'],
  ['endgame->salvagable', 'normalMagic'],
  ['endgame->conditionalhiders->rare', 'rare'],
  ['endgame->conditionalhiders->crafting', 'normalMagic'],
  ['rr', 'rare'],
  ['endgame->jewellery', 'normalMagic'],
  ['endgame->normalcraft->economy', 'normal'],
  ['endgame->normalcraft', 'normalMagic'],
  ['ut->rare', 'rare'],
  ['ut->magic', 'magic'],
  ['exoticmods', 'goodMods'],
  ['hidelayer', 'hides'],
  ['lowstrictnessshowlayer', 'shows'],
  ['leveling->rare', 'rare'],
  ['leveling->decorators->rare', 'rare'],
  ['decorators->leveling->magic', 'magic'],
  ['leveling->magic', 'magic'],
  ['leveling->normalmagic', 'normalMagic'],
  ['leveling->normalmagicremarkable', 'normalMagic'],
];

const under = (type: string, key: string) => type === key || type.startsWith(key + '->');

// `*->x` means the step `x` anywhere in the kind.
function matches(type: string, key: string): boolean {
  if (!key) return true;
  return key.startsWith('*->') ? type.split('->').includes(key.slice(3)) : under(type, key);
}

interface Range {
  min: number | null;
  max: number | null;
}

function rangeOf(t: NamedTier, key: string): Range {
  const range: Range = { min: null, max: null };
  for (const c of t.thresholds) {
    if (c.key !== key) continue;
    if (c.op === '>=' || c.op === '>') range.min = c.value + (c.op === '>' ? 1 : 0);
    else if (c.op === '<=' || c.op === '<') range.max = c.value - (c.op === '<' ? 1 : 0);
    else if (c.op === '=' || c.op === '==') range.min = range.max = c.value;
  }
  return range;
}

// null for a tier the app does not know: its own name is shown.
export function tierWords(t: NamedTier): Words | null {
  const letter = /^([a-e]|s)$/.exec(t.tier);
  if (letter) return { key: 'lf.n.letter', params: { n: t.tier.toUpperCase() } };
  // Amounts come from the rule itself: the filter changes them between versions.
  const stack = rangeOf(t, 'StackSize').min;
  if (stack && stack > 1) return { key: 'lf.n.amount', params: { n: stack } };
  if (under(t.type, 'uniques')) {
    const tier = /^t(\d)$/.exec(t.tier);
    if (tier) return { key: 'lf.n.tier', params: { n: tier[1] } };
  }
  const weapon = t.type.endsWith('->weapons') ? WEAPONS.get(t.tier) : undefined;
  if (weapon) return { key: `craft.class.${weapon}` };
  for (const [type, re, name] of NAMES) {
    if (!matches(t.type, type)) continue;
    const m = re.exec(t.tier);
    if (!m) continue;
    const n = m[1]?.toUpperCase();
    const key = 'lf.n.' + (name === 'def.*' ? `def.${m[1]}` : name);
    return n ? { key, params: { n } } : { key };
  }
  return null;
}

const plus = (key: string, r: Range): Words[] => {
  if (r.min !== null && r.max !== null) return [r.min === r.max ? { key: `lf.d.${key}`, params: { n: r.min } } : { key: `lf.d.${key}Range`, params: { a: r.min, b: r.max } }];
  if (r.min !== null) return [{ key: `lf.d.${key}From`, params: { n: r.min } }];
  return [];
};

function areaWords(t: NamedTier): Words[] {
  const { min, max } = rangeOf(t, 'AreaLevel');
  const campaignOnly = under(t.type, 'leveling') || under(t.type, 'decorators->leveling') || under(t.type, 'currency->leveling');
  if (max !== null && max <= CAMPAIGN_END) {
    if (max === CAMPAIGN_END && min === null) return campaignOnly ? [] : [{ key: 'lf.d.campaign' }];
    return [min === null ? { key: 'lf.d.areaTo', params: { n: max } } : { key: 'lf.d.areaRange', params: { a: min, b: max } }];
  }
  if (max !== null && max < 100) return [{ key: 'lf.d.areaTo', params: { n: max } }];
  // Most endgame rules start at 65: only worth saying where the same item also has campaign rules.
  if (min === ENDGAME_START) return under(t.type, 'gems->uncut') ? [{ key: 'lf.d.endgame' }] : [];
  return min !== null ? [{ key: 'lf.d.areaFrom', params: { n: min } }] : [];
}

function itemLevelWords(t: NamedTier): Words[] {
  const r = rangeOf(t, 'ItemLevel');
  // 65 is where the endgame starts, not a level the player looks for.
  if (r.max === null && r.min === ENDGAME_START) return [];
  return plus('ilvl', r);
}

function mapTierWords(t: NamedTier): Words[] {
  const r = rangeOf(t, 'WaystoneTier');
  if (/^waystone_t\d+$|^deco_wsup_t\d+$/.test(t.tier)) return [];
  return plus('tier', r);
}

// What tells apart tiers with the same name: rarity, level, quality, area.
export function tierDetails(t: NamedTier): Words[] {
  const found = NOTES.filter(([type]) => under(t.type, type)).sort((a, b) => b[0].length - a[0].length)[0];
  // The soft versions of a filter show tiers its hiding list only makes small.
  const note = found?.[1] === 'hides' && t.visibility !== 'Hide' ? null : found;
  const quality = rangeOf(t, 'Quality');
  const sockets = rangeOf(t, 'Sockets');
  const unidentified = rangeOf(t, 'UnidentifiedItemTier');
  const drop = rangeOf(t, 'DropLevel');
  return [
    ...(note ? [{ key: `lf.d.${note[1]}` }] : []),
    ...(quality.min ? [{ key: 'lf.d.qualityFrom', params: { n: quality.min } }] : []),
    ...(sockets.min ? [{ key: 'lf.d.socketsFrom', params: { n: sockets.min } }] : []),
    ...(unidentified.min !== null ? [{ key: 'lf.d.tierFrom', params: { n: unidentified.min } }] : []),
    ...mapTierWords(t),
    ...plus('level', rangeOf(t, 'GemLevel')),
    ...(drop.max !== null ? [{ key: 'lf.d.dropTo', params: { n: drop.max } }] : []),
    ...itemLevelWords(t),
    ...areaWords(t),
  ];
}
