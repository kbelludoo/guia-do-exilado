// Usage: node scripts/test-vendor-classes.mjs
// Each vendor class pattern must find its own "Item Class:" line and no other (1.0 shield split, Crossbows/Talismans).
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (/^\.\.?\//.test(spec) && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const { VENDOR_CLASSES, ANY_SHIELD, optPattern } = await import('../renderer/src/web/stash-search/vendor-regex.ts');
const { recoverVendorSel } = await import('../renderer/src/web/stash-search/vendor-regex-recover.ts');
const { CLASS_TO_CATEGORY, augCategoryOf, baseRuneSockets, canonicalClass } = await import('../renderer/src/web/price-check/filters/item-classes.ts');
const { modifiersPage } = await import('../renderer/src/parser/item-parser.ts');

const options = VENDOR_CLASSES.flatMap((g) => g.options);
const gameName = (opt) => (opt.id === 'shields' ? 'Shields' : opt.en);
const line = (cls) => `Item Class: ${cls}`;
const hits = (pattern, text) => new RegExp(pattern, 'i').test(text);

for (const opt of options) {
  const p = optPattern(opt, 'en');
  assert.ok(hits(p, line(gameName(opt))), `${opt.id}: "${p}" acha "${gameName(opt)}"`);
  for (const other of options) {
    if (other !== opt) assert.ok(!hits(p, line(gameName(other))), `${opt.id}: "${p}" não pode achar "${gameName(other)}"`);
  }
}
for (const cls of ['Shields', 'Tower Shields', 'Crest Shields', 'Targes']) assert.ok(hits(ANY_SHIELD.pattern, line(cls)), `Bases de itens acha ${cls}`);
assert.ok(!hits(ANY_SHIELD.pattern, line('Crossbows')) && !hits(ANY_SHIELD.pattern, line('Talismans')), 'Bases de itens: escudo não acha Bestas nem Talismãs');

// Searches saved before the change keep opening in "Personalizar".
assert.deepEqual(recoverVendorSel('"s: cr"')?.classes, ['crossbows'], 'busca antiga de Bestas');
assert.deepEqual(recoverVendorSel('"s: ta"')?.classes, ['talismans'], 'busca antiga de Talismãs');

// Option lines must not hit the lines every item shows (weapon properties, granted skills).
const { VENDOR_GROUPS, buildVendorRegex, optionAllowed } = await import('../renderer/src/web/stash-search/vendor-regex.ts');
const { refreshSavedSearches, refreshSavedText } = await import('../renderer/src/web/stash-search/vendor-regex-recover.ts');
const opt = (group, id) => VENDOR_GROUPS.find((g) => g.id === group).options.find((o) => o.id === id);
const lineCases = [
  ['speed', 'crit', 'en', ['27% increased Critical Hit Chance', '+1.5% to Critical Hit Chance', '27% increased Critical Hit Chance for Spells'], ['Critical Hit Chance: 5.00%']],
  ['speed', 'crit', 'pt', ['Chance de golpe crítico aumentada em 27%', 'Chance de golpe crítico de magias aumentada em 18% (rune)'], ['Chance de Golpe Crítico: 5.00%']],
  ['rarity', 'rare', 'pt', ['Raridade: Raro'], ['Concede Habilidade: Rasgar Alma nível 17', 'Raridade de Itens: +20% (augmented)']],
  ['rarity', 'magic', 'pt', ['Raridade: Mágico'], ['Concede Habilidade: Malícia nível 20']],
  ['rarity', 'normal', 'pt', ['Raridade: Normal'], ['Concede Habilidade: Nível 17']],
  ['damage', 'spelldmg', 'en', ['40% increased Spell Damage', '20% more Spell Damage'], ['+25% to Critical Spell Damage Bonus']],
  ['defmods', 'mana', 'en', ['+40 to maximum Mana', '12% increased maximum Mana'], ['20% of Damage is taken from Mana before Life']],
  ['skills', 'trap', 'en', ['+1 to Level of all Trap Skills'], ['+2 to Level of all Projectile Skills', '+1 to Level of all Skills']],
  ['skills', 'trap', 'pt', ['+2 ao nível de todas as habilidades de armadilha'], ['+2 ao nível de todas as habilidades', '+1 ao nível de todas as habilidades de projétil']],
  // Lines copied on the Portuguese client (21/12/2026, scripts/fixtures/itens-pt-21-12.txt).
  ['speed', 'crit', 'pt', ['+15% à chance de golpe crítico', 'Chance de golpe crítico aumentada em 44%'], ['Chance de Golpe Crítico: 20.00% (augmented)', 'Mutila ao causar golpe crítico — Valor não escalável']],
  ['defence', 'ar', 'pt', ['Armadura: 1200 (augmented)'], ['Armadura de Placas Maji', 'Armadura e evasão aumentadas em 230(200-260)%', 'Armadura, evasão e escudo de energia aumentados em 18% (rune)']],
  ['defence', 'ev', 'pt', ['Evasão: 1093 (augmented)'], ['Evasão e escudo de energia aumentados em 20%']],
  ['attr', 'dex', 'pt', ['+25 à Destreza', '+13 a todos os atributos'], ['Requer: Nível 78, 163 Des']],
  ['damage', 'flatfire', 'pt', ['Adiciona de 53 a 83 de dano de fogo'], ['Dano de Fogo: 53-83 (fire)']],
  ['rarity', 'rare', 'pt', ['Raridade: Raro'], ['Raridade de Itens: +37% (augmented)', 'Raridade de Monstros: +85% (augmented)']],
];
for (const [group, id, lang, yes, no] of lineCases) {
  const p = optPattern(opt(group, id), lang);
  for (const l of yes) assert.ok(hits(p, l), `${group}:${id} ${lang}: "${p}" acha "${l}"`);
  for (const l of no) assert.ok(!hits(p, l), `${group}:${id} ${lang}: "${p}" não pode achar "${l}"`);
}
// Classes that roll these lines keep the option on screen.
for (const [key, cls] of [['defmods:mana', 'wands'], ['defmods:mana', 'staves'], ['skills:melee', 'gloves'], ['skills:minion', 'helmets'], ['speed:crit', 'helmets'], ['skills:proj', 'quivers'], ['skills:trap', 'traps'], ['skills:trap', 'amulets'], ['skills:anyskill', 'gloves'], ['defmods:spirit', 'spears']])
  assert.ok(optionAllowed(new Set([cls]), ...key.split(':')), `${key} aparece em ${cls}`);

// Old saved searches: still open in "Personalizar" and get the new patterns (F6 pastes the saved text).
assert.deepEqual(recoverVendorSel('"s: da" "l hit c"')?.options, ['speed:crit'], 'busca antiga de crítico');
assert.deepEqual(recoverVendorSel('"m: ad" "de: r"')?.options, ['rarity:rare'], 'busca antiga de raridade em português');
assert.deepEqual(recoverVendorSel('"m: arc" "golpe cr.tico( |$)"')?.options, ['speed:crit'], 'busca antiga de crítico em português');
assert.deepEqual(recoverVendorSel('"m: arc" "^armad"')?.options, ['defence:ar'], 'busca antiga de armadura em português');
assert.equal(refreshSavedText('"m: arc" "golpe cr.tico( |$)" "^eva"'), '"m: arc" "nce de golpe cr.tico( |$)" "^eva"', 'busca antiga em português ganha o crítico novo; "^eva" do inglês fica');
assert.ok(hits(optPattern(VENDOR_CLASSES.flatMap((g) => g.options).find((x) => x.id === 'bows'), 'pt'), 'Classe do Item: Arcos'), 'classe Arcos');
assert.equal(refreshSavedText('"s: cr|s: bow" "l hit c"'), '"s: cro|s: bow" "(d|o) critical hit c"', 'busca escrita à mão troca só os trechos antigos');
const tower = { classes: ['tower'], options: ['rarity:rare'], modMode: 'any', moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0 };
assert.equal(refreshSavedText('"m: esc" "de: r"', tower), buildVendorRegex({ ...tower, classes: new Set(['tower']), options: new Set(['rarity:rare']), lang: 'pt' }).text, 'escudo torre em português refeito pelas escolhas');
const saved = [
  { id: 'a', name: 'Besta', category: '', variants: ['"s: cr" "adds.*phy"'] },
  { id: 'b', name: 'ok', category: '', variants: ['"s: boo" "movement speed"'] },
  { id: 'c', name: 'base', category: '', kind: 'base', variants: ['"m: esc" "vida m"'] },
];
const fixed = refreshSavedSearches(saved);
assert.deepEqual(fixed?.map((s) => s.variants[0]), ['"s: cro" "adds.*phy"', '"s: boo" "movement speed"', '"m: (esc|tarj)" "vida m"'], 'buscas salvas antigas corrigidas');
assert.equal(fixed?.[1], saved[1], 'busca sem trecho antigo fica igual');
assert.equal(refreshSavedSearches([saved[1]]), null, 'nada a corrigir');

for (const [cls, category] of [['Tower Shields', 'armour.towershield'], ['Crest Shields', 'armour.crestshield'], ['Targes', 'armour.targe']]) {
  assert.equal(CLASS_TO_CATEGORY[canonicalClass(cls)], category, `${cls}: categoria do trade`);
  assert.equal(augCategoryOf(cls), 'Shield', `${cls}: categoria de runa`);
  assert.equal(baseRuneSockets(cls), 1, `${cls}: soquetes normais`);
}
const shield = (itemClass, labels) => ({ itemClass, base: '', name: '', properties: labels.map((label) => ({ label })) });
assert.equal(modifiersPage(shield('Targes', ['Armour', 'Evasion Rating'])), 'Targes_str_dex');
assert.equal(modifiersPage(shield('Crest Shields', ['Armour', 'Energy Shield'])), 'Crest_Shields_str_int');
assert.equal(modifiersPage(shield('Tower Shields', ['Armour'])), 'Tower_Shields_str');
assert.equal(modifiersPage(shield('Shields', ['Armour'])), 'Shields_str');

// Every class shows a real item picture that ships with the app (Claws has no base in the game data yet).
const { CLASS_ITEM } = await import('../renderer/src/web/stash-search/regex.ts');
const { readFileSync, existsSync } = await import('node:fs');
const publicDir = new URL('../renderer/public/', import.meta.url);
const iconNames = (file) => JSON.parse(readFileSync(new URL(`data/${file}`, publicDir), 'utf8')).names;
const art = { ...iconNames('equipment-icons.json'), ...iconNames('base-icons.json') };
for (const { id } of options.filter((o) => o.id !== 'claws')) {
  const file = art[CLASS_ITEM[id]?.toLowerCase()];
  assert.ok(file && existsSync(new URL(file, publicDir)), `${id}: imagem de "${CLASS_ITEM[id]}"`);
}

console.log('ok (classes do Vendedor e escudos da 1.0)');
